import { openAsBlob } from "node:fs";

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
      ...(method === "PUT" ? { "If-None-Match": "*" } : {})
    }
  });
  const status = response.status;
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
