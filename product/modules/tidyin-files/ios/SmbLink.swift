import Foundation
import Network
import SMBClient

/// Why a share could not be used, in words the screen can turn into advice.
struct SmbFailure: Error {
    let kind: String
    let code: String

    init(_ kind: String, _ code: String = "") {
        self.kind = kind
        self.code = code
    }

    static func from(_ error: Error) -> SmbFailure {
        if let failure = error as? SmbFailure { return failure }
        if let response = error as? ErrorResponse {
            let status = response.header.status
            let code = String(format: "0x%08X", status)
            switch status {
            case 0xC000006D, 0xC000006A: return SmbFailure("auth", code)
            case 0xC000006E, 0xC0000072, 0xC0000234, 0xC0000071, 0xC0000224, 0xC0000193:
                return SmbFailure("accountUnavailable", code)
            case 0xC0000022: return SmbFailure("denied", code)
            case 0xC00000CC: return SmbFailure("shareMissing", code)
            case 0xC0000034, 0xC000003A, 0xC000000F: return SmbFailure("folderMissing", code)
            case 0xC00000C9, 0xC0000203, 0xC000035C: return SmbFailure("disconnected", code)
            default: return SmbFailure("unknown", code)
            }
        }
        if let network = error as? NWError {
            switch network {
            case .dns(let code): return SmbFailure(code == -65570 ? "localNetwork" : "notFound", "dns \(code)")
            case .posix(let code):
                let number = "posix \(code.rawValue)"
                switch code {
                case .ECONNREFUSED: return SmbFailure("refused", number)
                case .ETIMEDOUT, .EHOSTDOWN, .EHOSTUNREACH, .ENETUNREACH: return SmbFailure("timeout", number)
                case .ENETDOWN, .EPERM: return SmbFailure("localNetwork", number)
                default: return SmbFailure("disconnected", number)
                }
            default: return SmbFailure("unknown", "network")
            }
        }
        if error is ConnectionError { return SmbFailure("disconnected", "connection") }
        return SmbFailure("unknown", String((error as NSError).code))
    }
}

struct SmbAccount: Equatable {
    let server: String
    let user: String
    let password: String
    let share: String
}

/// One connection, used by one operation at a time. The library is async; the file
/// layer is not, so each operation is waited for here. Never call from the main thread.
final class SmbLink {
    private let queue: DispatchQueue
    private var client: SMBClient?
    private var account: SmbAccount?
    private let guardLock = NSLock()
    private var running: (SMBClient, () -> Void)?
    private var failed: [String: String]?
    private var failedAccount: SmbAccount?

    /// Why the last operation failed, so a screen can say so; nil once one has worked.
    /// Only for the share asked about: a failed try at another one says nothing about it.
    func lastFailure(server: String, share: String) -> [String: String]? {
        guardLock.lock()
        defer { guardLock.unlock() }
        guard failedAccount?.server == server, failedAccount?.share == share else { return nil }
        return failed
    }

    private func note(_ failure: SmbFailure?, _ account: SmbAccount) {
        guardLock.lock()
        failedAccount = failure == nil ? nil : account
        failed = failure.map { ["reason": $0.kind, "code": $0.code] }
        guardLock.unlock()
    }

    init(_ label: String) {
        queue = DispatchQueue(label: "tidyin.smb." + label, qos: .userInitiated)
    }

    private final class Box<T>: @unchecked Sendable {
        private let lock = NSLock()
        private var kept: Result<T, Error>?
        var result: Result<T, Error>? {
            lock.lock()
            defer { lock.unlock() }
            return kept
        }
        /// The first of the answer and a cancel wins.
        func offer(_ value: Result<T, Error>) {
            lock.lock()
            if kept == nil { kept = value }
            lock.unlock()
        }
    }

    private func wait<T>(_ client: SMBClient, seconds: Double, _ action: @escaping () async throws -> T) throws -> T {
        let box = Box<T>()
        let done = DispatchSemaphore(value: 0)
        guardLock.lock()
        running = (client, { box.offer(.failure(SmbFailure("cancelled"))); done.signal() })
        guardLock.unlock()
        defer {
            guardLock.lock()
            running = nil
            guardLock.unlock()
        }
        Task.detached {
            let result: Result<T, Error>
            do { result = .success(try await action()) } catch { result = .failure(error) }
            box.offer(result)
            done.signal()
        }
        guard done.wait(timeout: .now() + seconds) == .success, let result = box.result else {
            client.session.disconnect()
            throw SmbFailure("timeout", "wait")
        }
        return try result.get()
    }

    private func drop() {
        client?.session.disconnect()
        client = nil
        account = nil
    }

    private func connected(to wanted: SmbAccount) throws -> SMBClient {
        if let client, account == wanted { return client }
        drop()
        let next = SMBClient(host: wanted.server)
        do {
            try wait(next, seconds: 12) {
                let response = try await next.login(
                    username: wanted.user.isEmpty ? nil : wanted.user,
                    password: wanted.password.isEmpty ? nil : wanted.password)
                // A server may accept a wrong password as a guest. That is not the account asked for.
                if !wanted.user.isEmpty, response.sessionFlags.rawValue & 0x0001 != 0 {
                    throw SmbFailure("auth", "guest")
                }
                if !wanted.share.isEmpty { try await next.connectShare(wanted.share) }
            }
        } catch {
            next.session.disconnect()
            throw error
        }
        client = next
        account = wanted
        return next
    }

    /// A connection that was lost is made again once, without asking.
    func run<T>(_ wanted: SmbAccount, stage: String, seconds: Double = 30,
                _ action: @escaping (SMBClient) async throws -> T) throws -> T {
        try queue.sync {
            for attempt in 1...2 {
                do {
                    let client = try connected(to: wanted)
                    let value = try wait(client, seconds: seconds) { try await action(client) }
                    note(nil, wanted)
                    return value
                } catch {
                    let failure = SmbFailure.from(error)
                    note(failure, wanted)
                    tidyinDiagnostic("smb", stage, error)
                    DiagnosticStore.shared.append("smb", stage, failure.kind, nil,
                        value: "c" + failure.code.filter { $0.isLetter || $0.isNumber }, attempt: attempt)
                    // Only a status about the file itself leaves the connection usable.
                    let kept = ["folderMissing", "denied"].contains(failure.kind)
                    if !kept { drop() }
                    if attempt == 2 || failure.kind != "disconnected" { throw failure }
                }
            }
            throw SmbFailure("disconnected")
        }
    }

    /// Stops what is running now, from any thread.
    func cancel() {
        guardLock.lock()
        let current = running
        guardLock.unlock()
        current?.0.session.disconnect()
        current?.1()
    }
}
