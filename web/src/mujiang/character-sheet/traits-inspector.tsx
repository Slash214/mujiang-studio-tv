import { traitFields, type CharacterTraits } from "./traits";

export function CharacterTraitsInspector({ traits = {}, readOnly, save }: {
    traits?: CharacterTraits;
    readOnly: boolean;
    save: (traits: CharacterTraits) => void;
}) {
    return <section><h3>角色特征</h3>
        {(Object.keys(traitFields) as (keyof CharacterTraits)[]).map(key =>
            <label key={key} className="inspector-field"><span>{traitFields[key]}</span>
                <input aria-label={traitFields[key]} value={traits[key] ?? ""} disabled={readOnly}
                    onChange={event => save({ ...traits, [key]: event.target.value })} />
            </label>)}
    </section>;
}
