/**
 * ui.controls for the WoDX stand-in: the tool bar down the left of the page. As in Foundry's documented
 * getSceneControlButtons hook, it builds the controls as an object of groups by name ({tokens: {name, title, icon,
 * order, activeTool, tools: {name: {name, title, icon, order, button, toggle, active, visible, onChange}}}}), lets
 * every module add and hide tools, and draws each group's visible tools in order. A button tool runs its
 * onChange(event, true) when pressed; a toggle tool flips and runs onChange(event, active). The groups for map
 * layers (tiles, walls, lights and the rest) wait for the map, so only the tokens group shows now.
 * Written for WoDX from Foundry's documented API; no Foundry source was used.
 */
import {escapeHTML} from "./utils.mjs";

/** The groups a module may find, in Foundry's names; their tools come from the modules. */
function baseControls() {
  return {
    tokens: {name: "tokens", title: "Tokens", icon: "fa-solid fa-user", order: 1, activeTool: "select", visible: true,
      tools: {select: {name: "select", title: "Select", icon: "fa-solid fa-expand", order: 1, visible: false}}}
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
    const tools = sorted(group?.tools).filter(t => t.visible !== false);
    element.innerHTML = `<ol class="control-tools">${tools.map(t => {
      const on = t.toggle && t.active ? " active" : "";
      return `<li><button type="button" class="control-tool${on}" data-tool="${escapeHTML(t.name)}" title="${escapeHTML(t.title ?? t.name)}" aria-label="${escapeHTML(t.title ?? t.name)}"${t.toggle ? ` aria-pressed="${!!t.active}"` : ""}><i class="${escapeHTML(t.icon ?? "fa-solid fa-circle")}"></i></button></li>`;
    }).join("")}</ol>`;
    api.rendered = true;
    hooks.callAll("renderSceneControls", api, element, {});
  }

  async function onClick(event) {
    const btn = event.target.closest("[data-tool]");
    if ( !btn ) return;
    const tool = controls[active]?.tools?.[btn.dataset.tool];
    if ( !tool ) return;
    try {
      if ( tool.toggle ) {
        tool.active = !tool.active;
        await tool.onChange?.(event, tool.active);
        draw();
      } else {
        await (tool.onChange ?? tool.onClick)?.(event, true);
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
      draw();
    },
    initialize(options) { return api.activate(options); }
  };
  return api;
}
