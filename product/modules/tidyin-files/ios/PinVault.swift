import CommonCrypto
import Foundation
import Security

// This device-only verifier never enters SQLite or the JavaScript settings store.
final class PinVault {
    static let shared = PinVault()
    private let queue = DispatchQueue(label: "tidyin.pin-vault", qos: .userInitiated)
    private let service = "local.tidyin.app.lock"
    private let account = "pin-verifier"
    private let attempts = 5
    private let delay = 30.0
    private let rounds: UInt32 = 600_000

    private struct Record: Codable {
        var salt: Data
        var verifier: Data
        var failures: Int
        var untilWall: Double
        var untilUptime: Double
        var lastUptime: Double
        var biometric: Bool
        var idleSeconds: Double?
    }
    enum Failure: Error, CustomNSError {
        case keychain(OSStatus), derivation(Int32), invalidRecord, clock
        static var errorDomain: String { "tidyin.pin" }
        var errorCode: Int {
            switch self {
            case .keychain(let code), .derivation(let code): return Int(code)
            case .invalidRecord: return -1
            case .clock: return -2
            }
        }
    }
    enum Check: String { case ok, invalid, cooldown, unavailable }

    func perform<T>(_ operation: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do { continuation.resume(returning: try operation()) }
                catch { continuation.resume(throwing: error) }
            }
        }
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: account]
    }
    private func read() throws -> Record? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw tidyinGaveUp(Failure.keychain(status)) }
        guard let data = result as? Data else { throw tidyinGaveUp(Failure.invalidRecord) }
        let record: Record
        do { record = try JSONDecoder().decode(Record.self, from: data) }
        catch { tidyinDiagnostic("security", "decodePinRecord", error); throw Failure.invalidRecord }
        guard record.salt.count == 32, record.verifier.count == 32, record.failures >= 0 else { throw tidyinGaveUp(Failure.invalidRecord) }
        return record
    }
    private func save(_ record: Record) throws {
        let data = try JSONEncoder().encode(record)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            let added = SecItemAdd(item as CFDictionary, nil)
            guard added == errSecSuccess else { throw tidyinGaveUp(Failure.keychain(added)) }
        } else if status != errSecSuccess { throw Failure.keychain(status) }
    }
    private func derive(_ pin: String, salt: Data) throws -> Data {
        guard valid(pin) else { throw tidyinGaveUp(Failure.invalidRecord) }
        var key = Data(count: 32)
        let result = key.withUnsafeMutableBytes { output in
            salt.withUnsafeBytes { input in
                pin.withCString { password in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), password, strlen(password),
                        input.bindMemory(to: UInt8.self).baseAddress, salt.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), rounds,
                        output.bindMemory(to: UInt8.self).baseAddress, 32)
                }
            }
        }
        guard result == kCCSuccess else { throw tidyinGaveUp(Failure.derivation(result)) }
        return key
    }
    private func valid(_ pin: String) -> Bool {
        !pin.isEmpty
    }
    private func equal(_ lhs: Data, _ rhs: Data) -> Bool {
        guard lhs.count == rhs.count else { return tidyinGaveUp(false) }
        return zip(lhs, rhs).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
    }
    func state() throws -> (enabled: Bool, biometric: Bool, idleSeconds: Double) {
        let record = try read()
        let stored = record?.idleSeconds ?? 300
        return (record != nil, record?.biometric ?? false, [0.0, 60.0, 300.0, 900.0].contains(stored) ? stored : 300)
    }
    func create(_ pin: String) throws -> Check {
        guard valid(pin), try read() == nil else { return tidyinGaveUp(.invalid) }
        var salt = Data(count: 32)
        let random = salt.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }
        guard random == errSecSuccess else { throw tidyinGaveUp(Failure.keychain(random)) }
        try save(Record(salt: salt, verifier: try derive(pin, salt: salt), failures: 0,
                        untilWall: 0, untilUptime: 0, lastUptime: 0, biometric: false, idleSeconds: 300))
        return .ok
    }
    func check(_ pin: String) throws -> Check {
        guard var record = try read(), valid(pin) else { return tidyinGaveUp(.invalid) }
        guard let clock = TrashPurge.continuousClockMs() else { throw tidyinGaveUp(Failure.clock) }
        let uptime = clock / 1000
        let wall = Date().timeIntervalSince1970
        if record.failures >= attempts {
            if uptime < record.lastUptime {
                record.untilUptime = uptime + delay
                record.untilWall = wall + delay
            }
            guard uptime >= record.untilUptime && wall >= record.untilWall else {
                record.lastUptime = uptime
                try save(record)
                return .cooldown
            }
            record.failures = 0
        }
        if equal(try derive(pin, salt: record.salt), record.verifier) {
            record.failures = 0
            record.untilWall = 0
            record.untilUptime = 0
            record.lastUptime = uptime
            try save(record)
            return .ok
        }
        record.failures += 1
        record.lastUptime = uptime
        if record.failures >= attempts {
            record.untilWall = wall + delay
            record.untilUptime = uptime + delay
        }
        try save(record)
        return record.failures >= attempts ? .cooldown : .invalid
    }
    func remove() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess else { throw tidyinGaveUp(Failure.keychain(status)) }
    }
    func replace(_ pin: String) throws -> Check {
        guard valid(pin), var record = try read() else { return tidyinGaveUp(.invalid) }
        var salt = Data(count: 32)
        let random = salt.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }
        guard random == errSecSuccess else { throw tidyinGaveUp(Failure.keychain(random)) }
        record.salt = salt
        record.verifier = try derive(pin, salt: salt)
        record.failures = 0
        record.untilWall = 0
        record.untilUptime = 0
        try save(record)
        return .ok
    }
    func setBiometric(_ enabled: Bool) throws {
        guard var record = try read() else { throw tidyinGaveUp(Failure.invalidRecord) }
        record.biometric = enabled
        try save(record)
    }
    func setIdleSeconds(_ seconds: Double) throws {
        guard [0.0, 60.0, 300.0, 900.0].contains(seconds), var record = try read() else { throw tidyinGaveUp(Failure.invalidRecord) }
        record.idleSeconds = seconds
        try save(record)
    }
}
