export function bytes(n: number) {
  const scale = n >= 2 ** 30 ? 3 : n >= 2 ** 20 ? 2 : n >= 1024 ? 1 : 0;
  return (n / 1024 ** scale).toLocaleString("ru", { maximumFractionDigits: 1 }) + " " + ["Б", "КБ", "МБ", "ГБ"][scale];
}

export function remaining(seconds: number) {
  if (seconds < 1) return "< 1 с";
  if (seconds < 60) return Math.ceil(seconds) + " с";
  if (seconds < 3600) return Math.ceil(seconds / 60) + " мин";
  return Math.floor(seconds / 3600) + " ч " + Math.floor(seconds % 3600 / 60) + " мин";
}

export type Photo = { id: string; name: string; bytes: number | null; created_at: string };
export function transfer(token: string, file: File, keep: boolean, update: (loaded: number) => void) {
  return new Promise<Photo | { duplicate: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/photos/upload");
    xhr.responseType = "json";
    xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    xhr.setRequestHeader("X-Keep-Duplicate", keep ? "yes" : "no");
    xhr.upload.onprogress = e => update(e.loaded);
    xhr.onerror = () => reject(new Error("Соединение прервано"));
    xhr.onload = () => {
      if ((xhr.status === 201 && xhr.response?.id) || (xhr.status === 409 && xhr.response?.duplicate)) resolve(xhr.response);
      else reject(new Error(xhr.status === 413 ? "Файл больше 100 МБ" : xhr.response?.error || "Ошибка передачи"));
    };
    xhr.send(file);
  });
}
