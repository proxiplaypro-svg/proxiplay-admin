import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

// La callable adminSetMerchantCustomOffer a ete supprimee cote Functions
// (phase0 lot 0.10, CGV V2.1 : catalogue uniquement). L'Admin ne doit plus
// l'appeler, sinon l'action echoue en production apres le deploiement.
test("l'Admin n'appelle plus adminSetMerchantCustomOffer", () => {
  let hits = "";
  try {
    hits = execFileSync("git", ["grep", "-l", "adminSetMerchantCustomOffer", "--", "app", "lib", "components"], { encoding: "utf8" }).trim();
  } catch (error) {
    // git grep sort en code 1 quand il ne trouve rien : c'est le cas attendu.
    if ((error as { status?: number }).status !== 1) throw error;
  }
  assert.equal(hits, "", `fichiers qui appellent encore la callable supprimee :\n${hits}`);
});
