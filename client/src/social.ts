export const networks = {telegram: "Telegram", max: "MAX", vk: "ВК"};
export type Network = keyof typeof networks;

export function socialText(contact: {network?: Network; nickname?: string; telegram?: string}) {
  const name = (contact.nickname || contact.telegram || "").trim().replace(/^@/, "");
  return name ? networks[contact.network ?? "telegram"] + " · @" + name : "";
}
