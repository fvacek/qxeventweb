/**
 * Opens the browser's print dialog for a standalone HTML document, it offers printing as well as saving to PDF.
 * The document is printed from a hidden iframe, so the page stays as it is.
 * Browsers name the saved PDF after the page title, so it is `title` while the dialog is open.
 */
export function printHtml(html: string, title: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
    const pageTitle = document.title;

    const cleanup = () => {
      document.title = pageTitle;
      iframe.remove();
      resolve();
    };

    iframe.onload = () => {
      const win = iframe.contentWindow;
      if (!win) {
        iframe.remove();
        reject(new Error("Cannot open the print document"));
        return;
      }
      win.addEventListener("afterprint", () => setTimeout(cleanup), { once: true });
      document.title = title;
      win.focus();
      win.print();
    };
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
}

/** Makes a file name of the text by replacing the characters not allowed on common file systems. */
export function fileName(text: string): string {
  return text.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "file";
}

/** Saves the text as a file through the browser's download. */
export function downloadFile(content: string, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}
