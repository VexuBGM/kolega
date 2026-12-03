import { BUILDER_ID, type ChatColleague } from "@kolega/shared";
import { t } from "../i18n/bg.ts";

/** Строителят в чата: името над съобщенията му. Не е модул, затова id-то не е на модул. */
export const BUILDER: ChatColleague = { id: BUILDER_ID, name: t.builder.name };

/** С този tool KOLEGA започва строене на нов колега. */
export const BUILD_TOOL = "build_module";
/** С този tool KOLEGA продължава недовършено строене. */
export const RESUME_TOOL = "resume_build";
/** С този tool строителят сменя части от черновата. */
export const UPDATE_TOOL = "update_spec";
/** С този tool строителят приключва и показва резюмето. */
export const FINISH_TOOL = "finish_spec";
/** С този tool строителят праща желание за панела направо на пишещия кода му. */
export const PANEL_TOOL = "fix_panel";
