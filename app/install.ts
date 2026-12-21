// The extension package is public. Never send a directory name, local file
// or handle to the server. Keep the handle only for this save operation.
declare const __COMPANION_DIGEST__: string;
type EmptyFolder = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
type PickerWindow = Window & {
  showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<EmptyFolder>;
};

export const folderSupported = () =>
  window.isSecureContext && typeof (window as PickerWindow).showDirectoryPicker === "function";

export async function saveCompanion() {
  const folder = await (window as PickerWindow).showDirectoryPicker!({ mode: "readwrite" });
  for await (const _ of folder.keys()) return "occupied";
  const [response, { unzipSync }] = await Promise.all([
    fetch("/dropdeck-companion.zip", { credentials: "omit", redirect: "error", cache: "no-cache" }),
    import("fflate"),
  ]);
  if (!response.ok) throw Error();
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== __COMPANION_DIGEST__)
    return "changed";
  const files = unzipSync(new Uint8Array(bytes));
  const names = Object.keys(files).filter(name => name !== "manifest.json");
  if (!files["manifest.json"] || !names.length || names.some(n => !/^[\w-]+\.(js|png|css|html|txt)$/.test(n)))
    throw Error();
  // Only a complete directory should ever be recognized as an extension.
  for (const name of [...names, "manifest.json"]) {
    try {
      await folder.getFileHandle(name);
      return "occupied";
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
    }
    const file = await folder.getFileHandle(name, { create: true });
    const stream = await file.createWritable();
    try {
      await stream.write(new Uint8Array(files[name]));
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }
  return "saved";
}
