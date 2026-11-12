import crypto from "node:crypto";

const DIGITS = "0123456789";
const LETTERS = "abcdefghijklmnopqrstuvwxyz";

function randomChar(characters: string): string {
  const index = crypto.randomInt(0, characters.length);
  return characters[index];
}

export function generateVoucherCode(packageCode: string): string {
  if (!/^[A-Z0-9]{1,10}$/.test(packageCode)) {
    throw new Error("Kode paket tidak valid.");
  }

  let suffix = "";

  for (let i = 0; i < 4; i++) {
    suffix += randomChar(DIGITS);
  }

  suffix += randomChar(LETTERS);

  return `${packageCode}${suffix}`;
}
