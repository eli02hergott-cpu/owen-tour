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
  const plugin = new EventTarget();
  plugin.state = { loadingNode: null };
  plugin.updateNode = node => {
    updates.push(node);
    if (onUpdate) onUpdate(node);
  };
  let onUpdate;
  const refresh = run(SEL, pick, {start: "kitchen"}, byId, document, Image,
    plugin, URL, () => ({}));
  function arrive(id) {
    plugin.state.loadingNode = null;
    const event = new Event("node-changed");
    event.node = { id };
    plugin.dispatchEvent(event);
  }
  return {pick, updates, revoked, refresh, arrive,
    navigate(id) { plugin.state.loadingNode = id; },
    afterUpdate(callback) { onUpdate = callback; },
    counts: () => ({encodes, peak})};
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

test("switching immediately keeps navigation in control and publishes both rooms on arrival", async () => {
  const t = tour();
  t.pick.wall_paint = 39;
  const work = t.refresh();
  t.navigate("foyer");
  await work;
  assert.ok(!t.updates.some(n => n.id === "kitchen" || n.id === "foyer"));
  t.arrive("foyer");
  assert.equal(t.updates.length, 6);
  assert.equal(t.updates.at(-1).id, "foyer");
  await t.refresh();
  assert.equal(t.updates.length, 6);
  assert.deepEqual(t.counts(), {encodes: 6, peak: 1});
});

test("navigation after the first update keeps only the latest destination finish", async () => {
  const t = tour();
  t.afterUpdate(({ id }) => {
    assert.equal(id, "kitchen");
    t.afterUpdate(null);
    t.navigate("foyer");
  });
  t.pick.wall_paint = 39;
  await t.refresh();
  t.pick.wall_paint = 79;
  await t.refresh();
  assert.ok(!t.updates.some(n => n.id === "foyer"));
  t.arrive("foyer");
  const foyer = t.updates.filter(n => n.id === "foyer");
  assert.equal(foyer.length, 1);
  assert.ok(foyer[0].panorama.endsWith(SEL.rooms.foyer.find(l => l.slot === "wall_paint").opts["79"]));
  assert.equal(t.counts().peak, 1);
});

test("reverting while entering a room discards the staged paint", async () => {
  const t = tour();
  t.navigate("foyer");
  t.pick.wall_paint = 39;
  await t.refresh();
  delete t.pick.wall_paint;
  await t.refresh();
  t.arrive("foyer");
  assert.ok(!t.updates.some(n => n.id === "foyer"));
});
