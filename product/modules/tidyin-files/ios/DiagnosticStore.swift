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
    private var pending = Data()
    private var scheduled = false
    private var lastPrune: Date = .distantPast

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
                                                    options: .regularExpression) != nil else { return nil }
                let info: URLResourceValues
                do { info = try url.resourceValues(forKeys: keys) }
                catch {
                    // Do not call the diagnostic store recursively on a store failure.
                    let domain = DiagnosticDomain.classify((error as NSError).domain)
                    NSLog("[tidyin-diag] operation=diagnostics stage=segmentAttributes domain=%@ code=%ld",
                          domain.rawValue, (error as NSError).code)
                    return nil
                }
                guard info.isRegularFile == true, info.isSymbolicLink == false,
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

    // All calls run on queue. Batch small records so a directory scan and file
    // open do not occur for each event.
    private func flush() throws {
        guard !pending.isEmpty else { return }
        let directory = try directory()
        let now = Date()
        let info = try current?.resourceValues(forKeys: [.fileSizeKey, .creationDateKey])
        let rotate = (info?.fileSize ?? segmentBytes) + pending.count > segmentBytes
            || !Calendar.current.isDate(info?.creationDate ?? .distantPast, inSameDayAs: now)
        if rotate {
            let stamp = Int64(now.timeIntervalSince1970 * 1000)
            let url = directory.appendingPathComponent("\(stamp)-\(UUID().uuidString).jsonl")
            try Data().write(to: url, options: [.withoutOverwriting])
            current = url
        }
        guard let current else { return }
        let handle = try FileHandle(forWritingTo: current)
        do {
            try handle.seekToEnd()
            try handle.write(contentsOf: pending)
            try handle.close()
            pending.removeAll(keepingCapacity: true)
        } catch {
            do { try handle.close() } catch { NSLog("[tidyin-diag] diagnostic file close failed") }
            throw error
        }
        if rotate || now.timeIntervalSince(lastPrune) >= 60 {
            try prune(directory)
            lastPrune = now
        }
    }

    private func flushSafely() {
        do { try flush() }
        catch {
            // Bound memory if storage is unavailable.
            if pending.count > 64_000 { pending.removeAll(keepingCapacity: true) }
            NSLog("[tidyin-diag] diagnostic storage unavailable")
        }
    }

    func append(_ operation: String, _ stage: String, _ category: String, _ code: Int?,
                domain: DiagnosticDomain? = nil, details: DiagnosticDetails? = nil, depth: Int? = nil,
                attempt: Int? = nil, elapsedMs: Int? = nil, value: String? = nil,
                measurement: DiagnosticMeasurement? = nil, scriptContext: ScriptDiagnosticContext? = nil) {
        let identifier = #"^[A-Za-z][A-Za-z0-9]{0,39}$"#
        guard [operation, stage, category].allSatisfy({
            $0.range(of: identifier, options: .regularExpression) != nil
        }) else { return }
        queue.async {
            do {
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
                if let scriptContext {
                    record["reasonCode"] = scriptContext.reason.rawValue
                    if let source = scriptContext.source, let line = scriptContext.line {
                        record["source"] = source
                        record["line"] = line
                    }
                }
                var data = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys])
                data.append(0x0a)
                self.pending.append(data)
                if self.pending.count >= 64_000 { self.flushSafely() }
                if !self.scheduled {
                    self.scheduled = true
                    self.queue.asyncAfter(deadline: .now() + 0.5) {
                        self.scheduled = false
                        self.flushSafely()
                    }
                }
            } catch {
                NSLog("[tidyin-diag] diagnostic storage unavailable")
            }
        }
    }

    func exportData() throws -> Data {
        try queue.sync {
            try flush()
            let directory = try directory()
            try prune(directory)
            let entries = try segments(in: directory)
            var data = Data()
            for (url, _, _) in entries { data.append(try Data(contentsOf: url)) }
            return data
        }
    }

    // The JavaScript fatal handler runs on the bridge, outside this queue.
    // Flush records already enqueued before handing control back to React Native.
    func flushForFatal() {
        queue.sync { flushSafely() }
    }

    func export() throws -> URL? {
        let data = try exportData()
        guard !data.isEmpty else { return nil }
        let result = manager.temporaryDirectory.appendingPathComponent("tidyin-diagnostics-\(UUID().uuidString).jsonl")
        try data.write(to: result, options: [.withoutOverwriting])
        return result
    }

    func clear() throws {
        try queue.sync {
            pending.removeAll(keepingCapacity: true)
            let directory = try directory()
            for (url, _, _) in try segments(in: directory) { try manager.removeItem(at: url) }
            current = nil
            lastPrune = .distantPast
        }
    }
}
