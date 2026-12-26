// Run with node --test finishes.test.cjs. Use the actual tour script and room data,
// with stand-ins for drawing and the viewer so the test needs no browser or CDN.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const SEL = require("./sel.json");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const setup = html.slice(html.indexOf("const cur = "), html.indexOf('$("#tNote")'));
const queue = html.slice(html.indexOf("const SELROOMS = "), html.indexOf("const board = "));

function tour() {
  const pick = {}, updates = [], revoked = [];
  let encodes = 0, active = 0, peak = 0;
  class Image { set src(value) { this.path = value; this.onload(); } }
  const document = { createElement() {
    const sources = [];
    return {
      getContext: () => ({ drawImage: (img) => sources.push(img.path) }),
      toBlob(done) {
        encodes++;
        peak = Math.max(peak, ++active);
        setImmediate(() => { active--; done(sources.join("|")); });
      },
    };
  }};
  const URL = { createObjectURL: (s) => s, revokeObjectURL: (s) => revoked.push(s) };
  const byId = Object.fromEntries(require("./tour.json").nodes.map(n => [n.id, n]));
  const run = new Function("SEL", "pick", "data", "byId", "document", "Image", "tour", "URL", "$",
    setup + queue + "\nreturn refresh");
  const refresh = run(SEL, pick, {start: "kitchen"}, byId, document, Image,
    { updateNode: node => updates.push(node) }, URL, () => ({}));
  return {pick, updates, revoked, refresh, counts: () => ({encodes, peak})};
}

test("only touched rooms re-encode, and reverting to default retires the old URL", async () => {
  const t = tour();
  t.pick.wall_paint = 39;
  await t.refresh();
  assert.equal(t.updates.length, 6);
  assert.equal(t.updates[0].id, "kitchen");
  t.pick.siding = SEL.slots.siding.options[1].i;
  await t.refresh();
  await t.refresh();
  assert.equal(t.updates.length, 7);
  assert.equal(t.updates[6].id, "front");
  delete t.pick.siding;
  await t.refresh();
  assert.deepEqual(t.updates[7], {id: "front", panorama: "p/front-4k.jpg"});
  assert.deepEqual(t.revoked, [t.updates[6].panorama]);
  assert.deepEqual(t.counts(), {encodes: 7, peak: 1});
});

test("rapid changes serialize and never display stale paint", async () => {
  const t = tour();
  t.pick.wall_paint = 39;
  const work = t.refresh();
  t.pick.wall_paint = 79;
  t.refresh();
  await work;
  assert.equal(t.updates.length, 6);
  for (const {id, panorama} of t.updates) {
    assert.ok(panorama.endsWith(SEL.rooms[id].find(l => l.slot === "wall_paint").opts["79"]));
  }
  assert.deepEqual(t.counts(), {encodes: 7, peak: 1});
});
