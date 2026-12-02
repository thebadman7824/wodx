/**
 * ui.controls for the WoDX stand-in: the tool bar down the left of the page. As in Foundry's documented
 * getSceneControlButtons hook, it builds the controls as an object of groups by name ({tokens: {name, title, icon,
 * order, activeTool, tools: {name: {name, title, icon, order, button, toggle, active, visible, onChange}}}}), lets
 * every module add and hide tools, and draws the groups along the top of the bar and the chosen group's visible tools
 * in order. A button tool runs its onChange(event, true) when pressed; a toggle tool flips and runs
 * onChange(event, active); any other tool becomes the group's active tool. Choosing a group brings its map layer
 * forward (the walls, regions and lighting groups show those and let the Storyteller draw them). The tokens, walls,
 * regions and lighting groups are built here; the tiles, drawings, notes, sounds and templates groups and the ruler
 * come with the rest of the map (map.mjs).
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {escapeHTML} from "./utils.mjs";

/** The groups a module may find, in Foundry's names; their tools come from the modules. */
function baseControls() {
  const gm = !!globalThis.game?.user?.isGM;
  return {
    tokens: {name: "tokens", title: "Tokens", icon: "fa-solid fa-user", order: 1, activeTool: "select", visible: true, layer: "tokens",
      tools: {select: {name: "select", title: "Select", icon: "fa-solid fa-expand", order: 1, visible: false}}},
    walls: {name: "walls", title: "Walls and doors", icon: "fa-solid fa-dungeon", order: 3, activeTool: "walls", visible: gm, layer: "walls",
      tools: {
        select: {name: "select", title: "Pick a wall (Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        walls: {name: "walls", title: "Draw walls", icon: "fa-solid fa-bars", order: 2},
        doors: {name: "doors", title: "Draw doors", icon: "fa-solid fa-door-open", order: 3},
        windows: {name: "windows", title: "Draw windows (they let sight through)", icon: "fa-solid fa-window-maximize", order: 4}
      }},
    regions: {name: "regions", title: "Regions", icon: "fa-solid fa-draw-polygon", order: 4, activeTool: "rectangle", visible: gm, layer: "regions",
      tools: {
        select: {name: "select", title: "Pick a region (a double click opens it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        rectangle: {name: "rectangle", title: "Draw a rectangle region", icon: "fa-regular fa-square", order: 2},
        ellipse: {name: "ellipse", title: "Draw an ellipse region", icon: "fa-regular fa-circle", order: 3}
      }},
    lighting: {name: "lighting", title: "Lighting", icon: "fa-regular fa-lightbulb", order: 5, activeTool: "light", visible: gm, layer: "lighting",
      tools: {
        select: {name: "select", title: "Pick a light (drag to move, a double click opens it; Delete takes it away)", icon: "fa-solid fa-expand", order: 1},
        light: {name: "light", title: "Place a light (drag out its reach)", icon: "fa-solid fa-lightbulb", order: 2},
        day: {name: "day", title: "Day: no darkness", icon: "fa-solid fa-sun", order: 3, button: true,
          onChange: () => globalThis.canvas?.scene?.update({"environment.darknessLevel": 0})},
        night: {name: "night", title: "Night: full darkness", icon: "fa-solid fa-moon", order: 4, button: true,
          onChange: () => globalThis.canvas?.scene?.update({"environment.darknessLevel": 1})}
      }}
  };
}

const sorted = obj => Object.values(obj ?? {}).filter(Boolean).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

export function makeControls({hooks}) {
  let controls = {};
  let active = "tokens";
  let element = null;

  /** Ask every module for its tools again, then draw them. */
  function collect() {
    controls = baseControls();
    try { hooks.callAll("getSceneControlButtons", controls); }
    catch (err) { console.error("WoDX stand-in | a module's tools could not be added", err); }
    // A module written for an older Foundry may hand back arrays of tools: read those too
    for ( const c of Object.values(controls) ) if ( Array.isArray(c.tools) ) c.tools = Object.fromEntries(c.tools.map(t => [t.name, t]));
    if ( !controls[active] ) active = "tokens";
  }

  function draw() {
    if ( typeof document === "undefined" || !document.body ) return;
    if ( !element ) {
      element = document.createElement("nav");
      element.id = "controls";
      element.setAttribute("aria-label", "Tools");
      document.body.append(element);
      element.addEventListener("click", onClick);
    }
    const group = controls[active];
    const groups = sorted(controls).filter(c => c.visible !== false);
    const tools = sorted(group?.tools).filter(t => t.visible !== false);
    const groupBar = groups.length > 1 ? `<ol class="control-groups">${groups.map(c => `<li><button type="button" class="scene-control${c.name === active ? " active" : ""}" data-control="${escapeHTML(c.name)}" title="${escapeHTML(c.title ?? c.name)}" aria-label="${escapeHTML(c.title ?? c.name)}"><i class="${escapeHTML(c.icon ?? "fa-solid fa-circle")}"></i></button></li>`).join("")}</ol>` : "";
    element.innerHTML = `${groupBar}<ol class="control-tools">${tools.map(t => {
      const on = (t.toggle && t.active) || (!t.toggle && !t.button && group.activeTool === t.name && !t.onChange) ? " active" : "";
      return `<li><button type="button" class="control-tool${on}" data-tool="${escapeHTML(t.name)}" title="${escapeHTML(t.title ?? t.name)}" aria-label="${escapeHTML(t.title ?? t.name)}"${t.toggle ? ` aria-pressed="${!!t.active}"` : ""}><i class="${escapeHTML(t.icon ?? "fa-solid fa-circle")}"></i></button></li>`;
    }).join("")}</ol>`;
    api.rendered = true;
    hooks.callAll("renderSceneControls", api, element, {});
  }

  /** Bring the chosen group's map layer forward. */
  function layers() {
    const c = globalThis.canvas;
    if ( !c?.layerFor ) return;
    for ( const name of ["tokens", "walls", "regions", "lighting", "tiles", "drawings", "notes", "sounds", "templates"] ) {
      const layer = c[name];
      if ( !layer ) continue;
      if ( controls[active]?.layer === name ) layer.activate?.(); else layer.deactivate?.();
    }
  }

  async function onClick(event) {
    const groupBtn = event.target.closest("[data-control]");
    if ( groupBtn ) return api.activate({control: groupBtn.dataset.control});
    const btn = event.target.closest("[data-tool]");
    if ( !btn ) return;
    const tool = controls[active]?.tools?.[btn.dataset.tool];
    if ( !tool ) return;
    try {
      if ( tool.toggle ) {
        tool.active = !tool.active;
        await tool.onChange?.(event, tool.active);
        draw();
      } else if ( tool.button || tool.onChange || tool.onClick ) {
        await (tool.onChange ?? tool.onClick)?.(event, true);
      } else {
        controls[active].activeTool = tool.name;
        draw();
      }
    } catch (err) { console.error(`WoDX stand-in | the tool "${tool.name}" failed`, err); }
  }

  const api = {
    rendered: false,
    get element() { return element; },
    get controls() { return controls; },
    get control() { return controls[active] ?? null; },
    get tool() { const c = controls[active]; return c?.tools?.[c.activeTool] ?? null; },
    get activeControl() { return active; },
    get activeTool() { return controls[active]?.activeTool ?? null; },
    /** Draw the tools again; reset asks the modules for them again (Foundry's render({reset: true})). */
    render({reset = false} = {}) { if ( reset || !Object.keys(controls).length ) collect(); draw(); return api; },
    activate({control, tool} = {}) {
      if ( control && controls[control] ) active = control;
      if ( tool && controls[active]?.tools?.[tool] ) controls[active].activeTool = tool;
      layers();
      draw();
    },
    initialize(options) { return api.activate(options); }
  };
  return api;
}
