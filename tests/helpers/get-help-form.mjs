// Shared harness for GetHelpForm tests. It runs the real component and its
// callbacks with a real RHF form control. React hooks are a small stand-in:
// state persists across renders, and effects run after a render when their
// dependencies change, or after every render when they have none (as React does).
// This is NOT a DOM/browser test.
import { createFormControl } from "react-hook-form";
import { appLoader } from "./load-app.mjs";

export function memoryStorage() {
  const values = new Map();
  return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
}

export function find(node, predicate, found = []) {
  if (!node || typeof node !== "object") return found;
  if (predicate(node)) found.push(node);
  for (const child of [node.props?.children].flat(Infinity)) find(child, predicate, found);
  return found;
}

export const textOf = (node) => typeof node === "string" ? node : [node?.props?.children].flat(Infinity).map((c) =>
  typeof c === "string" || typeof c === "number" ? String(c) : c && typeof c === "object" ? textOf(c) : "").join("");

export const tick = () => new Promise((resolve) => setImmediate(resolve));

export async function getHelpFormHarness({ props = {}, storage = memoryStorage(), submit } = {}) {
  const states = [], refs = [], effectDeps = [];
  const focused = [];
  const fieldIds = [];
  let nextFieldId = 0, si = 0, ri = 0, ei = 0, form, pending = [];
  const animals = () => form.control._formValues.animals ?? [];
  const loadForm = appLoader({
    react: {
      useState(initial) { const i = si++; if (!(i in states)) states[i] = initial; return [states[i], (v) => { states[i] = typeof v === "function" ? v(states[i]) : v; }]; },
      useRef(initial) { const i = ri++; return refs[i] ??= { current: initial }; },
      useEffect(effect, deps) {
        const i = ei++;
        const previous = effectDeps[i];
        const changed = !deps || !previous || deps.length !== previous.length || deps.some((d, n) => !Object.is(d, previous[n]));
        effectDeps[i] = deps;
        if (changed) pending.push(effect);
      },
    },
    "react-hook-form": {
      // RHF only clones plain objects of its own realm; the component runs in a vm
      // sandbox, so copy the defaults across or values and defaults would share objects.
      useForm(formOptions) { form ??= createFormControl({ ...formOptions, defaultValues: JSON.parse(JSON.stringify(formOptions.defaultValues)) }); return { ...form, formState: { errors: form.control._formState.errors, isSubmitting: false } }; },
      useWatch({ name }) { return form.control._formValues[name]; },
      // Stable ids per animal, as RHF keys them: removing one keeps the others' ids.
      useFieldArray() {
        while (fieldIds.length < animals().length) fieldIds.push(`field-${nextFieldId++}`);
        fieldIds.length = animals().length;
        return {
          fields: animals().map((_, i) => ({ id: fieldIds[i] })),
          append(value) { form.control._formValues.animals = [...animals(), value]; fieldIds.push(`field-${nextFieldId++}`); },
          remove(index) { form.control._formValues.animals = animals().filter((_, i) => i !== index); fieldIds.splice(index, 1); },
        };
      },
    },
    "@/features/assistance/actions/submitGetHelpRequest": {
      async submitGetHelpRequest(envelope) {
        if (!submit) throw new Error("not sent in these tests");
        return submit(envelope);
      },
    },
  }, {}, {
    window: { sessionStorage: storage },
    document: { getElementById: (id) => ({ focus() { focused.push(id); }, scrollIntoView() {} }) },
    crypto: { randomUUID: () => "7b828e94-bc49-435b-a1dc-f2d4d01f6fe0" },
    queueMicrotask,
  });
  const { GetHelpForm } = loadForm("src/features/assistance/components/GetHelpForm.tsx");
  const render = () => {
    si = 0; ri = 0; ei = 0; pending = [];
    const tree = GetHelpForm(props);
    const run = pending; pending = [];
    run.forEach((effect) => effect());
    // Real useForm marks its control mounted in an effect after the first render.
    form.control._state.mount = true;
    return tree;
  };
  render(); await tick(); render();
  return {
    render, storage, focused,
    get form() { return form; },
    byId: (id, tree = render()) => find(tree, (n) => n.props?.id === id)[0],
    async submitForm() {
      const formNode = find(render(), (n) => n.type === "form")[0];
      await formNode.props.onSubmit({ preventDefault() {}, persist() {} });
      await tick();
      return render();
    },
    async changeSpecies(position, value) {
      const select = find(render(), (n) => n.type === "select" && n.props.id === `animal-${position}-species`)[0];
      await select.props.onChange({ target: { name: select.props.name, value }, type: "change" });
    },
    clickAdd() { find(render(), (n) => n.type === "button" && n.props.id === "add-animal")[0].props.onClick(); return render(); },
    clickRemove(position) {
      find(render(), (n) => n.type === "button" && /^Remove /.test(n.props["aria-label"] ?? "") &&
        n.props["aria-label"].startsWith(`Remove Animal ${position}`))[0].props.onClick();
      return render();
    },
    liveText: (tree = render()) => textOf(find(tree, (n) => n.props?.["aria-live"] === "polite")[0]),
  };
}
