import Foundation

// Only these fixed fields may carry typed diagnostic values.
enum DiagnosticFlag: String {
    case isTargetUnderRoot, hasNonASCII
}

enum DiagnosticDepth: String {
    case rootDepth, targetDepth
}

enum DiagnosticMeasurement {
    case flag(DiagnosticFlag, Bool)
    case depth(DiagnosticDepth, Int)

    func apply(to record: inout [String: Any]) {
        switch self {
        case let .flag(key, value): record[key.rawValue] = value
        case let .depth(key, value):
            if value >= 0 { record[key.rawValue] = value }
        }
    }
}

// Only fixed identifiers, classified domains and numeric codes are accepted.
final class DiagnosticStore {
    static let shared = DiagnosticStore()
    private let queue = DispatchQueue(label: "tidyin.diagnostics")
    private let manager = FileManager.default
    private let maximumBytes = 10_000_000
    private let segmentBytes = 512_000
    private let retention: TimeInterval = 7 * 24 * 60 * 60
    private var current: URL?

    private func directory() throws -> URL {
        var url = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                  appropriateFor: nil, create: true)
            .appendingPathComponent("tidyin-diagnostics", isDirectory: true)
        try manager.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
        return url
    }

    private func segments(in directory: URL) throws -> [(URL, Int, Date)] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
        return try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
            .compactMap { url in
                guard url.lastPathComponent.range(of: #"^\d{13}-[A-F0-9-]{36}\.jsonl$"#,
                                                    options: .regularExpression) != nil,
                      let info = try? url.resourceValues(forKeys: keys),
                      info.isRegularFile == true, info.isSymbolicLink == false,
                      let size = info.fileSize, let date = info.contentModificationDate else { return nil }
                return (url, size, date)
            }.sorted { $0.0.lastPathComponent < $1.0.lastPathComponent }
    }

    private func prune(_ directory: URL) throws {
        let entries = try segments(in: directory)
        var total = entries.reduce(0) { $0 + $1.1 }
        let cutoff = Date().addingTimeInterval(-retention)
        for (url, size, modified) in entries where modified < cutoff || total > maximumBytes {
            try manager.removeItem(at: url)
            total -= size
            if current == url { current = nil }
        }
    }

    func append(_ operation: String, _ stage: String, _ category: String, _ code: Int?,
                domain: DiagnosticDomain? = nil, details: DiagnosticDetails? = nil, depth: Int? = nil,
                attempt: Int? = nil, elapsedMs: Int? = nil, value: String? = nil,
                measurement: DiagnosticMeasurement? = nil) {
        let identifier = #"^[A-Za-z][A-Za-z0-9]{0,39}$"#
        guard [operation, stage, category].allSatisfy({
            $0.range(of: identifier, options: .regularExpression) != nil
        }) else { return }
        queue.async {
            do {
                let directory = try self.directory()
                let now = Date()
                var record: [String: Any] = [
                    "time": Int64(now.timeIntervalSince1970 * 1000),
                    "operation": operation, "stage": stage, "category": category
                ]
                if let code { record["code"] = code }
                if let attempt { record["attempt"] = attempt }
                if let elapsedMs { record["elapsedMs"] = elapsedMs }
                if let value, value.range(of: identifier, options: .regularExpression) != nil { record["value"] = value }
                measurement?.apply(to: &record)
                if let domain { record["domain"] = domain.rawValue }
                if let message = details?.message { record["message"] = message }
                if let reason = details?.reason { record["reason"] = reason }
                if let depth { record["depth"] = depth }
                var data = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys])
                data.append(0x0a)
                let info = try self.current?.resourceValues(forKeys: [.fileSizeKey, .creationDateKey])
                let rotate = (info?.fileSize ?? self.segmentBytes) + data.count > self.segmentBytes
                    || !(Calendar.current.isDate(info?.creationDate ?? .distantPast, inSameDayAs: now))
                if rotate {
                    let stamp = Int64(now.timeIntervalSince1970 * 1000)
                    let url = directory.appendingPathComponent("\(stamp)-\(UUID().uuidString).jsonl")
                    try Data().write(to: url, options: [.withoutOverwriting])
                    self.current = url
                }
                guard let current = self.current else { return }
                let handle = try FileHandle(forWritingTo: current)
                do {
                    try handle.seekToEnd()
                    try handle.write(contentsOf: data)
                    try handle.close()
                } catch {
                    do { try handle.close() } catch { NSLog("[tidyin-diag] diagnostic file close failed") }
                    throw error
                }
                try self.prune(directory)
            } catch {
                NSLog("[tidyin-diag] diagnostic storage unavailable")
            }
        }
    }

    func export() throws -> URL? {
        try queue.sync {
            let directory = try directory()
            try prune(directory)
            let entries = try segments(in: directory)
            guard !entries.isEmpty else { return nil }
            var data = Data()
            for (url, _, _) in entries { data.append(try Data(contentsOf: url)) }
            guard !data.isEmpty else { return nil }
            let result = manager.temporaryDirectory.appendingPathComponent("tidyin-diagnostics-\(UUID().uuidString).jsonl")
            try data.write(to: result, options: [.withoutOverwriting])
            return result
        }
    }

    func clear() throws {
        try queue.sync {
            let directory = try directory()
            for (url, _, _) in try segments(in: directory) { try manager.removeItem(at: url) }
            current = nil
        }
    }
}
