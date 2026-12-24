import Foundation
import Photos

/// Adds files to the Photos app. Only the permission to add is asked for; nothing there is read.
enum PhotoSaving {
    /// Blocks the calling queue while the system asks. Never call on the main queue.
    static func authorized() -> Bool {
        let asked = DispatchSemaphore(value: 0)
        var status = PHAuthorizationStatus.notDetermined
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { answer in
            status = answer
            asked.signal()
        }
        asked.wait()
        return status == .authorized || status == .limited
    }

    /// The file is copied as it is, so nothing is converted and the source stays.
    static func add(_ file: URL, video: Bool) -> String {
        do {
            try PHPhotoLibrary.shared().performChangesAndWait {
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = file.lastPathComponent
                PHAssetCreationRequest.forAsset().addResource(with: video ? .video : .photo,
                                                              fileURL: file, options: options)
            }
            return "saved"
        } catch {
            tidyinDiagnostic("photoSave", "add", error)
            switch (error as? PHPhotosError)?.code {
            case .invalidResource?: return "unsupported"
            case .notEnoughSpace?: return "noSpace"
            default: return "failed"
            }
        }
    }
}

typealias PhotoSaver = (String, String?, Bool, @escaping @Sendable (String) -> Void) -> Void

extension TidyinFilesModule {
    /// The viewer's way to save the page it shows.
    func photoSaver(scope: String) -> PhotoSaver {
        { [weak self] path, identity, video, done in
            self?.photoQueue.async { [weak self] in
                guard let self else { return }
                done(self.saveToPhotos(scope: scope, path: path, identity: identity, video: video))
            }
        }
    }

    func saveToPhotos(scope: String, path: String, identity: String?, video: Bool) -> String {
        guard PhotoSaving.authorized() else { return tidyinGaveUp("denied") }
        do {
            if let record = try bookmark.managedShare(scope) {
                // A file on a share has no path on this device; fetch it, hand it over, drop it.
                return try withScratch("save") { scratch in
                    PhotoSaving.add(try bookmark.share.download(record, path: path, expected: identity, under: scratch),
                                    video: video)
                }
            }
            let lease = try bookmark.mediaLease(scope: scope, path: path, expected: identity, operation: "photoSave")
            return withExtendedLifetime(lease) { PhotoSaving.add(lease.url, video: video) }
        } catch {
            tidyinDiagnostic("photoSave", "read", error)
            return "unreadable"
        }
    }
}
