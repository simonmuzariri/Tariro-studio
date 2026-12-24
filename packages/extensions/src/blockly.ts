/**
 * Glue between our extension manifests and a Blockly instance. Blockly is passed in (not
 * imported) so the renderer and headless Node tests share exactly one Blockly copy each.
 */
import type * as BlocklyNS from 'blockly';
import { pinOptions, type BoardDefinition, type ExtensionRegistry, type PinKind, type ToolboxCategorySpec } from '@tariro-studio/core';
import { mlContext } from './ml-blocks.js';

type Blockly = typeof BlocklyNS;

const registered = new WeakSet<object>();

/**
 * Register our custom field types and JSON-defined blocks. `getBoard` is read whenever a pin
 * dropdown opens, so switching boards immediately changes the offered pins.
 */
export function registerBlockly(Blockly: Blockly, registry: ExtensionRegistry, getBoard: () => BoardDefinition): void {
  if (registered.has(Blockly)) return;
  registered.add(Blockly);

  class FieldTariroPin extends Blockly.FieldDropdown {
    constructor(pinKind: PinKind, value?: string) {
      super(() => pinOptions(getBoard(), pinKind) as BlocklyNS.MenuOption[]);
      if (value !== undefined) this.setValue(value);
    }

    static override fromJson(options: BlocklyNS.FieldDropdownFromJsonConfig): FieldTariroPin {
      const o = options as { pinKind?: PinKind; value?: string };
      return new FieldTariroPin(o.pinKind ?? 'digital', o.value);
    }

    /** Keep a pin that the current board lacks (the generator warns instead of losing data). */
    protected override doClassValidation_(newValue?: unknown): string | null {
      return typeof newValue === 'string' && newValue.length > 0 ? newValue : null;
    }

    /** Show the stored value even when it is not in the current board's option list. */
    protected override getText_(): string | null {
      const v = this.getValue();
      return v === null ? null : String(v);
    }
  }
  Blockly.fieldRegistry.register('field_tariro_pin', FieldTariroPin as unknown as BlocklyNS.fieldRegistry.RegistrableField);

  /** A machine-learning model of the project (value: its id; shown: its name). Read when the menu opens. */
  class FieldTariroModel extends Blockly.FieldDropdown {
    constructor(kind: 'classify' | 'predict', value?: string) {
      super(() => {
        const list = mlContext.models.filter((m) => m.kind === kind);
        return (list.length ? list.map((m) => [m.name, m.id]) : [['(make a model in Machine learning)', '']]) as BlocklyNS.MenuOption[];
      });
      if (value !== undefined) this.setValue(value);
    }
    static override fromJson(options: BlocklyNS.FieldDropdownFromJsonConfig): FieldTariroModel {
      const o = options as { modelKind?: 'classify' | 'predict'; value?: string };
      return new FieldTariroModel(o.modelKind ?? 'classify', o.value);
    }
    protected override doClassValidation_(newValue?: unknown): string | null {
      return typeof newValue === 'string' ? newValue : null;
    }
    protected override getText_(): string | null {
      const id = this.getValue();
      return mlContext.models.find((m) => m.id === id)?.name ?? (id ? String(id) : 'model');
    }
  }
  Blockly.fieldRegistry.register('field_tariro_model', FieldTariroModel as unknown as BlocklyNS.fieldRegistry.RegistrableField);

  /** One of the classes of the model chosen in the same block's MODEL field. */
  class FieldTariroModelClass extends Blockly.FieldDropdown {
    constructor(value?: string) {
      super(function (this: BlocklyNS.FieldDropdown) {
        const id = this.getSourceBlock()?.getFieldValue('MODEL');
        const classes = mlContext.models.find((m) => m.id === id)?.classes ?? [];
        return (classes.length ? classes.map((c) => [c, c]) : [['(choose a model)', '']]) as BlocklyNS.MenuOption[];
      });
      if (value !== undefined) this.setValue(value);
    }
    static override fromJson(options: BlocklyNS.FieldDropdownFromJsonConfig): FieldTariroModelClass {
      return new FieldTariroModelClass((options as { value?: string }).value);
    }
    protected override doClassValidation_(newValue?: unknown): string | null {
      return typeof newValue === 'string' ? newValue : null;
    }
    protected override getText_(): string | null {
      const v = this.getValue();
      return v ? String(v) : 'class';
    }
  }
  Blockly.fieldRegistry.register('field_tariro_model_class', FieldTariroModelClass as unknown as BlocklyNS.fieldRegistry.RegistrableField);

  const defs = registry
    .blocks()
    .filter((b) => !b.builtin && b.json)
    .map((b) => b.json!);
  Blockly.common.defineBlocksWithJsonArray(defs);
}

type ToolboxJson = BlocklyNS.utils.toolbox.ToolboxDefinition;

/** Blockly category-toolbox JSON for a board. */
export function buildToolbox(categories: ToolboxCategorySpec[]): ToolboxJson {
  return {
    kind: 'categoryToolbox',
    contents: categories.map((c) =>
      c.custom
        ? { kind: 'category', name: c.name, categorystyle: c.style, custom: c.custom, toolboxitemid: c.id }
        : {
            kind: 'category',
            name: c.name,
            categorystyle: c.style,
            toolboxitemid: c.id,
            contents: c.contents.map((item) =>
              item.kind === 'block'
                ? {
                    kind: 'block',
                    type: item.type,
                    ...(item.inputs ? { inputs: item.inputs } : {}),
                    ...(item.fields ? { fields: item.fields } : {}),
                    ...(item.extraState !== undefined ? { extraState: item.extraState } : {}),
                  }
                : item.kind === 'sep'
                  ? { kind: 'sep', ...(item.gap ? { gap: String(item.gap) } : {}) }
                  : { kind: 'label', text: item.text },
            ),
          },
    ),
  } as ToolboxJson;
}
