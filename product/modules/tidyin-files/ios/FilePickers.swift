import Foundation
import PhotosUI
import UIKit

@MainActor
final class FolderPicker: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private var completion: (([URL]) -> Void)?

    init(completion: @escaping ([URL]) -> Void) { self.completion = completion }

    // Several callbacks can report the same dismissal; only the first counts.
    private func finish(_ urls: [URL]) {
        let pending = completion
        completion = nil
        pending?(urls)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish([])
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish([])
    }
}

@MainActor
final class ImportPhotoPicker: NSObject, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    private var completion: (([NSItemProvider]) -> Void)?

    init(completion: @escaping ([NSItemProvider]) -> Void) { self.completion = completion }

    private func take() -> (([NSItemProvider]) -> Void)? {
        let pending = completion
        completion = nil
        return pending
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let pending = take()
        // A cancelled picker may already be gone, and then dismiss never calls back.
        if results.isEmpty {
            picker.dismiss(animated: true)
            pending?([])
            return
        }
        picker.dismiss(animated: true) { pending?(results.map(\.itemProvider)) }
    }

    // A downward swipe closes the picker without reporting a result.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        take()?([])
    }
}
