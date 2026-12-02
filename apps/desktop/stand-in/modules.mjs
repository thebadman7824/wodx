/**
 * Which modules a world runs, in the order they load: each active module after every module it requires (its
 * manifest's relationships.requires), as Foundry orders them. A required module that is not installed is named in
 * missing, and the modules that need it are left out. Written for WoDX; no Foundry source was used.
 */
export function loadOrder(manifests, wanted) {
  const byId = new Map(manifests.map(m => [m.id, m]));
  const out = [];
  const state = new Map();
  const missing = [];
  /** True when the module and everything it requires can load. */
  const visit = (id, from) => {
    if ( state.has(id) ) return state.get(id) !== false;
    const m = byId.get(id);
    if ( !m ) { missing.push(from ? `${id} (needed by ${from})` : id); state.set(id, false); return false; }
    state.set(id, true);
    const ok = (m.relationships?.requires ?? []).map(r => visit(r.id, id)).every(Boolean);
    if ( !ok ) { state.set(id, false); return false; }
    out.push(m);
    return true;
  };
  for ( const id of wanted ) visit(id, null);
  return {order: out, missing};
}
