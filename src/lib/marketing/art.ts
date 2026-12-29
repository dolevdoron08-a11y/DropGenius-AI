/** A plain drawing for practice products that have no photo. Real products are never made up: they need a real photo. */
const D: Record<string, string> = {
  pets: '<ellipse cx="32" cy="42" rx="14" ry="12"/><ellipse cx="13" cy="29" rx="6" ry="8"/><ellipse cx="25" cy="18" rx="6" ry="9"/><ellipse cx="40" cy="18" rx="6" ry="9"/><ellipse cx="51" cy="29" rx="6" ry="8"/>',
  home: '<path d="M32 6L4 30h8v26h14V40h12v16h14V30h8z"/>', kitchen: '<path d="M10 26h44v18a10 10 0 01-10 10H20a10 10 0 01-10-10zM6 19h52v5H6z"/><circle cx="32" cy="14" r="5"/>', fitness: '<path d="M18 29h28v6H18z"/><rect x="10" y="16" width="9" height="32" rx="4"/><rect x="45" y="16" width="9" height="32" rx="4"/><rect x="3" y="22" width="6" height="20" rx="3"/><rect x="55" y="22" width="6" height="20" rx="3"/>',
  beauty: '<rect x="22" y="32" width="20" height="26" rx="4"/><path d="M25 30V13l14-6v23z"/>', any: '<rect x="8" y="30" width="48" height="28" rx="4"/><path d="M5 19h54v9H5z"/><path d="M32 18C22 18 16 6 24 5s8 9 8 13c0-4 0-14 8-13s2 13-8 13z" fill="none" stroke="#fff" stroke-width="5"/>',
};
export const artFor = (niche: string | null) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="#fff">${D[niche ?? ""] ?? D.any}</svg>`;
