import { openAsBlob } from "node:fs";
import { SaxesParser } from "saxes";

export const cloud = "https://cloud.productivumtesting.ru";

export class PhotoError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function dav(method: string, path: string, body?: Blob) {
  const { NC_USER: user, NC_APP_PASSWORD: password } = process.env;
  if (!user || !password) throw new PhotoError(503, "Не настроено подключение к Nextcloud.");
  const url = cloud + "/remote.php/dav/files/" + [user, ...path.split("/")].map(encodeURIComponent).join("/");
  const response = await fetch(url, {
    method, body, redirect: "error", signal: AbortSignal.timeout(120000),
    headers: {
      Authorization: "Basic " + Buffer.from(user + ":" + password).toString("base64"),
      ...(method === "PUT" ? { "If-None-Match": "*" } : {}),
      ...(method === "PROPFIND" ? { Depth: "1", "Content-Type": "application/xml" } : {})
    }
  });
  const status = response.status;
  if (method === "PROPFIND" && status === 207) return response;
  if (method === "GET" && status === 200) return response;
  await response.body?.cancel();
  if (method === "MKCOL" && (status === 201 || status === 405)) return response;
  if (method === "PUT" && status === 201) return response;
  if (method === "DELETE" && [204, 200, 404].includes(status)) return response;
  console.error("Nextcloud", method, status);
  throw new PhotoError(502, "Nextcloud не подтвердил операцию. Проверьте подключение и свободное место.");
}

export async function makeFolder(folder: string) {
  let path = "";
  for (const part of folder.split("/")) {
    path = path ? path + "/" + part : part;
    await dav("MKCOL", path);
  }
}

export async function putPhoto(path: string, file: string, type: string) {
  await dav("PUT", path, await openAsBlob(file, { type }));
}

export const removePhoto = (path: string) => dav("DELETE", path);
export const readPhoto = (path: string) => dav("GET", path);

// Closed galleries only retain the folder path. Older uploads also lack a byte count.
export async function folderFiles(folder: string) {
  const response = await dav("PROPFIND", folder, new Blob([
    '<d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>'
  ]));
  const files = new Map<string, number>();
  const xml = new SaxesParser({ xmlns: true });
  let field = "", href = "", length = "";
  xml.on("opentag", tag => {
    field = tag.local;
    if (field === "response") href = length = "";
  });
  xml.on("text", value => {
    if (field === "href") href += value;
    if (field === "getcontentlength") length += value;
  });
  xml.on("closetag", tag => {
    field = "";
    if (tag.local !== "response" || !/^\d+$/.test(length.trim())) return;
    const name = decodeURIComponent(href.trim().split("/").pop() ?? "");
    if (/^[^/\\]+\.(jpe?g|png|webp|heic|heif|avif|tiff?|gif)$/i.test(name)) files.set(name, Number(length));
  });
  xml.write(await response.text()).close();
  return files;
}
