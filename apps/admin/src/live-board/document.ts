// Only application code enters srcdoc. The parent sends application data as structured
// messages once this frame is ready, and keeps the admin session out of the sandbox.
import page from "./page.html?raw";
import main from "./main.css?raw";
import editorCss from "./editor.css?raw";
import alerts from "./reminders.css?raw";
import recordsCss from "./records.css?raw";
import timingCss from "./timing.css?raw";
import layout from "./console.css?raw";
import roles from "./roles.css?raw";
import setup from "./setup.css?raw";
import slidesCss from "./slides.css?raw";
import hostCss from "./host-desk.css?raw";
import deckCss from "./host-deck.css?raw";
import host from "./host-desk.js?raw";
import deck from "./host-deck.js?raw";
import editor from "./editor.js?raw";
import core from "./core.js?raw";
import reminders from "./reminders.js?raw";
import timing from "./timing.js?raw";
import slides from "./slides.js?raw";
import view from "./view.js?raw";
import settings from "./settings.js?raw";
import records from "./records.js?raw";
import actions from "./actions.js?raw";
import session from "./session.js?raw";

const css = [main, editorCss, alerts, recordsCss, timingCss, layout, roles, setup, slidesCss, hostCss, deckCss].join("\n");
const js = [editor, core, reminders, timing, slides, view, settings, records, actions, deck, host, session].join("\n");
export default page.replace("/*STYLES*/", () => css).replace("/*SCRIPTS*/", () => js);
