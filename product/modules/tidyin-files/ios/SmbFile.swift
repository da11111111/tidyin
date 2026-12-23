import AVFoundation
import Foundation
import SMBClient
import UniformTypeIdentifiers

/// One file on a share: streamed to the player, or copied to a temporary file for pictures.
final class SmbFile: NSObject, AVAssetResourceLoaderDelegate {
    private static let chunk: UInt64 = 1 << 20
    private static let largestPicture: UInt64 = 200 << 20
    private let link: SmbLink
    private let account: SmbAccount
    private let path: String
    let entry: SmbEntry
    let url: URL
    private let loading = DispatchQueue(label: "tidyin.smb.loading")
    private let work = DispatchQueue(label: "tidyin.smb.reading", qos: .userInitiated)
    // Touched only while the link runs an operation, one at a time.
    private var reader: FileReader?
    private var readerOwner: ObjectIdentifier?
    private let copyLock = NSLock()
    private var copy: URL?

    init(link: SmbLink, account: SmbAccount, path: String, entry: SmbEntry) {
        self.link = link
        self.account = account
        self.path = path
        self.entry = entry
        let ext = (path as NSString).pathExtension.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
        url = URL(string: "tidyin-smb://media/\(UUID().uuidString)" + (ext.isEmpty ? "" : "." + ext))!
    }

    func asset() -> AVURLAsset {
        let asset = AVURLAsset(url: url)
        asset.resourceLoader.setDelegate(self, queue: loading)
        return asset
    }

    private func read(offset: UInt64, length: UInt32) throws -> Data {
        let path = path
        return try link.run(account, stage: "read") { client in
            if self.reader == nil || self.readerOwner != ObjectIdentifier(client) {
                self.reader = client.fileReader(path: path)
                self.readerOwner = ObjectIdentifier(client)
            }
            return try await self.reader!.read(offset: offset, length: length)
        }
    }

    private func closeReader() {
        guard let reader else { return }
        self.reader = nil
        _ = diagnosticOptional("smb", "close") {
            try link.run(account, stage: "close", seconds: 5) { _ in try await reader.close() }
        }
    }

    func head(_ length: Int) throws -> Data {
        try read(offset: 0, length: UInt32(min(UInt64(length), entry.size)))
    }

    func localCopy() throws -> URL {
        copyLock.lock()
        defer { copyLock.unlock() }
        if let copy { return copy }
        guard entry.size <= Self.largestPicture else { throw SmbFailure("unknown", "tooLarge") }
        let target = FileManager.default.temporaryDirectory
            .appendingPathComponent("tidyin-smb-" + url.lastPathComponent)
        var data = Data()
        data.reserveCapacity(Int(entry.size))
        while UInt64(data.count) < entry.size {
            let part = try read(offset: UInt64(data.count),
                                length: UInt32(min(Self.chunk, entry.size - UInt64(data.count))))
            if part.isEmpty { throw SmbFailure("disconnected", "shortRead") }
            data.append(part)
        }
        closeReader()
        try data.write(to: target, options: .atomic)
        copy = target
        return target
    }

    deinit {
        if let copy {
            _ = diagnosticOptional("smb", "removeCopy") { try FileManager.default.removeItem(at: copy) }
        }
        // The handle has to be closed on the server, or the file stays open there.
        if let reader {
            let link = link, account = account
            DispatchQueue.global(qos: .utility).async {
                _ = diagnosticOptional("smb", "close") {
                    try link.run(account, stage: "close", seconds: 5) { _ in try await reader.close() }
                }
            }
        }
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if let information = request.contentInformationRequest {
            information.contentType = (UTType(filenameExtension: url.pathExtension) ?? .mpeg4Movie).identifier
            information.contentLength = Int64(entry.size)
            information.isByteRangeAccessSupported = true
        }
        guard let wanted = request.dataRequest else {
            request.finishLoading()
            return true
        }
        let size = entry.size
        let end = wanted.requestsAllDataToEndOfResource ? size
            : min(size, UInt64(wanted.requestedOffset) + UInt64(wanted.requestedLength))
        serve(request, offset: UInt64(wanted.currentOffset), end: end)
        return true
    }

    /// One part at a time, so that a request made meanwhile, such as after a seek, gets a turn.
    private func serve(_ request: AVAssetResourceLoadingRequest, offset: UInt64, end: UInt64) {
        work.async { [self] in
            guard !request.isCancelled, !request.isFinished else { return }
            guard offset < end else {
                request.finishLoading()
                return
            }
            do {
                let part = try read(offset: offset, length: UInt32(min(Self.chunk, end - offset)))
                guard !part.isEmpty else { throw SmbFailure("disconnected", "shortRead") }
                guard !request.isCancelled else { return }
                request.dataRequest?.respond(with: part)
                serve(request, offset: offset + UInt64(part.count), end: end)
            } catch {
                tidyinDiagnostic("smb", "stream", error)
                request.finishLoading(with: error)
            }
        }
    }
}
