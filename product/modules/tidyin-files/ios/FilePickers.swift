import Foundation
import PhotosUI
import UIKit

@MainActor
final class FolderPicker: NSObject, UIDocumentPickerDelegate {
    let completion: ([URL]) -> Void

    init(completion: @escaping ([URL]) -> Void) { self.completion = completion }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        completion(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        completion([])
    }
}

@MainActor
final class ImportPhotoPicker: NSObject, PHPickerViewControllerDelegate {
    let completion: ([NSItemProvider]) -> Void

    init(completion: @escaping ([NSItemProvider]) -> Void) { self.completion = completion }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true) { [completion] in completion(results.map(\.itemProvider)) }
    }
}
