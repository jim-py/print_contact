// Run via docker compose run --rm --no-deps -T server node --input-type=module < deploy/check-cloud.mjs
const { NC_USER: user, NC_APP_PASSWORD: password } = process.env;
if (!user || !password) throw Error("Set NC_USER and NC_APP_PASSWORD in .env");
const url = "https://cloud.productivumtesting.ru/remote.php/dav/files/" + encodeURIComponent(user) + "/";
const result = await fetch(url, {
  method: "PROPFIND", redirect: "error", signal: AbortSignal.timeout(15000),
  headers: { Depth: "0", Authorization: "Basic " + Buffer.from(user + ":" + password).toString("base64") }
});
await result.body?.cancel();
console.log("Nextcloud WebDAV HTTP", result.status);
if (result.status !== 207) process.exitCode = 1;
