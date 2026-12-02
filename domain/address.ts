export const ADDRESS_HINT = "Add a street number and a street name.";
export const ADDRESS_CONFIRM_HINT = "Confirm the service address.";

const STREET = /^(\d+)\s+([A-Za-z][A-Za-z0-9.'-]*)/;

export type AddressCheck = { ready: false; hint: string } | { ready: true; serviceAddress: string };

export function checkAddress(raw: string): AddressCheck {
  const text = raw.trim().replace(/\s+/g, " ").replace(/,\s*$/, "");
  if (!STREET.test(text)) return { ready: false, hint: ADDRESS_HINT };
  return { ready: true, serviceAddress: withLocality(text) };
}

function withLocality(text: string): string {
  const hasCity = /\bann arbor\b/i.test(text);
  const hasState = /\b(?:MI|Michigan)\b/.test(text);
  if (hasCity && hasState) return text;
  if (hasCity) return `${text}, MI`;
  if (hasState) return text.replace(/\b(?:MI|Michigan)\b/, "Ann Arbor, MI");
  return `${text}, Ann Arbor, MI`;
}

export function confirmLine(serviceAddress: string): string {
  return `Confirm service address: ${serviceAddress}`;
}
