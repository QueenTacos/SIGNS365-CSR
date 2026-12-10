// Suggestions only — never saved automatically. Ported from the prototype's mapping rules.
export const CATALOG: Record<string, string[]> = {
  BANNER: ["13OZ", "15OZ", "18OZ", "18OZ DS", "CANVAS", "ECONOSTAND", "HDPE", "MESH", "NO CURL", "POSTER"],
  RIGID: ["ACRYLIC", "ALUMINUM", "BACKLIT", "CORO", "FOAMCORE", "JBOND", "POLYAIR", "POLYSTYRENE", "PVC", "Other"],
  ADHESIVE: ["3MIJ35C", "3MIJ180C", "BOOTPRINT", "CLING - GF207", "CLING - GF208", "DRY ERASE", "DUALVIEW SS", "DUALVIEW DS", "FOOTPRINT", "GF203OAPAE", "GF830", "LOW WALL TAC", "ORAJET CLEAR", "ONE WAY - 50/50", "ONE WAY - 70/30", "REFLECTIVE"],
  HANDHELD: ["HANDHELD SS", "HANDHELD DS", 'HARD CARDS .025"', 'HARD CARDS .04"'],
  MAGNET: ["CUSTOM MAGNET", "VEHICLE MAGNET"],
  APPAREL: ["DTF", "T-SHIRTS"],
  STAKES: ["CUSTOM BRANDED PRODUCT CATALOG", "PRODUCT CATALOG", "HEAVY DUTY STEP STAKES", "STANDOFFS SILVER", "STANDOFFS BLACK", "STEP STAKES"],
};

export function suggestProducts(materialType: string | null | undefined, description: string | null | undefined): string[] {
  const cat = materialType || "";
  const s = String(description || "").toUpperCase();
  const out: string[] = [];
  if (!CATALOG[cat]) return out;
  const add = (name: string, rx: RegExp) => { if (rx.test(s)) out.push(name); };
  const ds = /\bDS\b|DOUBLE SIDED/.test(s);
  switch (cat) {
    case "BANNER":
      add("13OZ", /13\s*OZ/); add("15OZ", /15\s*OZ/);
      if (/18\s*OZ/.test(s)) out.push(ds ? "18OZ DS" : "18OZ");
      add("CANVAS", /CANVAS/); add("ECONOSTAND", /ECONO\s*(?:BANNER\s*)?STAND/); add("HDPE", /HDPE/);
      add("MESH", /MESH/); add("NO CURL", /NO[ -]?CURL/); add("POSTER", /POSTER/);
      break;
    case "RIGID":
      CATALOG.RIGID.filter((x) => x !== "Other").forEach((x) => add(x, new RegExp("\\b" + x + "\\b")));
      break;
    case "ADHESIVE":
      for (const p of ["3MIJ35C", "3MIJ180C", "BOOTPRINT", "FOOTPRINT", "GF203OAPAE", "GF830", "LOW WALL TAC", "ORAJET CLEAR", "DRY ERASE"])
        add(p, new RegExp(p.replace(/ /g, "\\s*")));
      add("CLING - GF207", /GF207/); add("CLING - GF208", /GF208/); add("REFLECTIVE", /REFLECTIVE|ORALITE/);
      add("ONE WAY - 50/50", /50\/50/); add("ONE WAY - 70/30", /70\/30/);
      if (/DUAL\s*VIEW/.test(s)) { if (ds) out.push("DUALVIEW DS"); else if (/\bSS\b|SINGLE SIDED/.test(s)) out.push("DUALVIEW SS"); }
      break;
    case "HANDHELD":
      if (/HARD CARD/.test(s)) { add('HARD CARDS .025"', /\.025/); add('HARD CARDS .04"', /\.04/); }
      else if (ds) out.push("HANDHELD DS");
      else if (/\bSS\b|SINGLE SIDED/.test(s)) out.push("HANDHELD SS");
      break;
    case "MAGNET":
      add("CUSTOM MAGNET", /CUSTOM MAGNET/); add("VEHICLE MAGNET", /VEHICLE MAGNET/);
      break;
    case "APPAREL":
      add("DTF", /\bDTF\b/); add("T-SHIRTS", /T[ -]?SHIRTS?/);
      break;
    case "STAKES":
      if (/HEAVY DUTY|\bHD\b/.test(s) && /STAKE/.test(s)) out.push("HEAVY DUTY STEP STAKES");
      else add("STEP STAKES", /STEP\s*STAKE/);
      if (/CATALOG/.test(s)) out.push(/CUSTOM BRANDED/.test(s) ? "CUSTOM BRANDED PRODUCT CATALOG" : "PRODUCT CATALOG");
      add("STANDOFFS SILVER", /STANDOFF.*SILVER/); add("STANDOFFS BLACK", /STANDOFF.*BLACK/);
      break;
  }
  return out;
}

/** Maps only unambiguous internal fault text. Anything uncertain returns null. */
export function suggestFault(fault: string | null | undefined): string | null {
  const s = String(fault || "").toUpperCase().trim();
  if (!s || /UNKNOWN|UNCONFIRM|UNDETERMIN|SUSPECT|POTENTIAL|VERIFY|PENDING|POSSIBLE|\/|\bAND\b/.test(s)) return null;
  if (/^FEDEX(?: ERROR)?$/.test(s)) return "FEDEX";
  if (/^PROD(?:UCTION)?(?: ERROR)?$/.test(s)) return "PRODUCTION";
  if (/^FC(?: ERROR)?$|^FLIGHT CHECK(?: ERROR)?$/.test(s)) return "FLIGHT CHECK";
  if (/^CS(?: ERROR)?$|^CUSTOMER SERVICE(?: ERROR)?$/.test(s)) return "CUSTOMER SERVICE";
  if (/^CUSTOMER(?: (?:FILE|ORDERING|INSTALLATION|EXPECTATION))?(?: ERROR)?$/.test(s)) return "CUSTOMER";
  if (/^SITE(?: ERROR)?$/.test(s)) return "SITE";
  return null;
}

export function suggestResolution(resolution: string | null | undefined): string | null {
  const s = String(resolution || "").toUpperCase();
  if (!s || /LOOKING INTO|UNSPECIFIED|UNKNOWN|PENDING|OR |\bAND\b/.test(s)) return null;
  const m = [/REPRINT/.test(s) ? "REPRINT" : "", /REFUND/.test(s) ? "REFUND" : "", /DISCOUNT|CREDIT/.test(s) ? "DISCOUNT/CREDIT" : ""].filter(Boolean);
  return m.length === 1 ? m[0] : null;
}
