"use client";

import { useId, useState } from "react";
import { useTranslations } from "@/app/lib/localization/client";
import { isValid, readConfig, SETTING_GROUPS, toNumber, valueOf, withValue, type ConfigTexts, type GameSetting } from "./game-settings";
import { inputClass } from "./styles";

type FieldProps = { setting: GameSetting; value: unknown; onChange: (value: unknown) => void };

/** The game's own settings as fields over the text of its config files: each change goes into that text and leaves the rest alone. */
export function GameSettingsForm({ draft, disabled, onChange }: { draft: ConfigTexts; disabled: boolean; onChange: (draft: ConfigTexts) => void }) {
    const { t } = useTranslations("server-v2");

    /** One setting of a file that can be read. */
    function field(setting: GameSetting, config: Record<string, unknown>) {
        const Field = setting.type === "switch" ? SwitchField : ValueField;
        return <Field key={setting.key} setting={setting} value={valueOf(config, setting)}
            onChange={(value) => onChange({ ...draft, [setting.file]: withValue(draft[setting.file], setting, value) })} />;
    }

    return <fieldset disabled={disabled} className="min-w-0 space-y-6">{SETTING_GROUPS.map(({ id, file, settings }) => {
        const config = readConfig(draft[file]);
        return <fieldset key={id} className="min-w-0">
            <legend className="text-sm font-semibold">{t(`setting.group.${id}`)}</legend>
            {config === null ? <p role="alert" className="mt-3 text-sm leading-6 text-red-300">{t("config.unreadable", { file })}</p> : <>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">{settings.filter(({ type }) => type !== "switch").map((setting) => field(setting, config))}</div>
                <div className="mt-4 grid gap-x-6 gap-y-3 rounded-md border border-white/10 bg-white/[0.02] p-4 sm:grid-cols-2">{settings.filter(({ type }) => type === "switch").map((setting) => field(setting, config))}</div>
            </>}
        </fieldset>;
    })}</fieldset>;
}

/** A setting that is on or off. */
function SwitchField({ setting, value, onChange }: FieldProps) {
    const { t } = useTranslations("server-v2");
    return <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} className="mt-1 accent-gold" />{t(`setting.${setting.key}`)}{value === undefined && ` (${t("setting.fromCampaign")})`}</label>;
}

/** A number or a choice, with the reason below it when the game would not take it. */
function ValueField({ setting, value, onChange }: FieldProps) {
    const { t } = useTranslations("server-v2");
    const problem = useSettingProblem();
    const id = useId();
    const invalid = !isValid(setting, value);
    const shared = { value, onChange, className: `${inputClass} mt-2`, "aria-invalid": invalid, "aria-describedby": invalid ? id : undefined };

    return <div className="text-sm">
        <label>{t(`setting.${setting.key}`)}{setting.type === "choice" ? <ChoiceInput {...shared} setting={setting} /> : <NumberInput {...shared} />}</label>
        {invalid && <p id={id} role="alert" className="mt-1 text-xs leading-5 text-red-300">{problem(setting)}</p>}
    </div>;
}

type InputProps = Omit<FieldProps, "setting"> & { className: string; "aria-invalid": boolean; "aria-describedby"?: string };

/** The choices of a setting; one the game would not take, or that is up to the campaign, shows but cannot be picked. */
function ChoiceInput({ setting, value, onChange, ...shared }: InputProps & { setting: Extract<GameSetting, { type: "choice" }> }) {
    const { t } = useTranslations("server-v2");
    return <select {...shared} value={String(value)} onChange={(event) => onChange(event.target.value)}>
        {value === undefined && <option disabled value="undefined">{t("setting.fromCampaign")}</option>}
        {shared["aria-invalid"] && <option disabled>{String(value)}</option>}
        {setting.choices.map((choice, index) => <option key={choice} value={choice}>{t(`choice.${setting.names?.[index] ?? choice}`)}</option>)}
    </select>;
}

/** A number, shown as it is being typed, so "0." does not become "0" under the viewer's fingers. */
function NumberInput({ value, onChange, ...shared }: InputProps) {
    const [typed, setTyped] = useState<string | null>(null);
    return <input {...shared} inputMode="decimal" value={typed ?? String(value)} onBlur={() => setTyped(null)}
        onChange={(event) => { setTyped(event.target.value); onChange(toNumber(event.target.value)); }} />;
}

/** Says what the game takes for a setting. */
export function useSettingProblem() {
    const { t, number } = useTranslations("server-v2");
    return (setting: GameSetting) => {
        if (setting.type !== "number") return t("setting.chooseOne");
        return setting.whole ? t("setting.whole", { min: number(setting.min), max: number(setting.max) }) : t("setting.notNegative");
    };
}
