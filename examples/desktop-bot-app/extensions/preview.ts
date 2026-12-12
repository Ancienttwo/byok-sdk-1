// Desktop preview only (#3166). No execution entry, credential or tool configuration is required.
const binding = {
  location: ['device', 'host', 'service'],
  protocol: ['mcp', 'cli', 'http', 'internal'],
  custody: ['none', 'device', 'host', 'service'],
  effect: ['read', 'write'],
} as const;

type Binding = { readonly [K in keyof typeof binding]: (typeof binding)[K][number] };
const dependencies = ['cli', 'renderer', 'filesystem', 'runtime'] as const;
const recoveries = ['retry', 'read-back', 'confirm'] as const;
const sources = ['product', 'user', 'tenant'] as const;
type Dependency = (typeof dependencies)[number];
type Entry = 'person' | 'bot' | 'routine';

export interface Operation extends Binding {
  readonly id: string;
  readonly needs: readonly Dependency[];
  readonly recovery: (typeof recoveries)[number];
}

/** The Host supplies its own reviewed binding and current facts for one account and target. */
export interface HostEvidence extends Binding {
  readonly id: string;
  readonly source: (typeof sources)[number];
  readonly available: boolean;
  readonly enabled: boolean;
  readonly environment: readonly Dependency[];
  readonly grants: Readonly<Partial<Record<Entry, boolean>>>;
}

interface Blocker {
  readonly reason: 'disabled' | 'unavailable' | 'binding-mismatch' | `missing-${Dependency}`;
  readonly resolver: 'owner' | 'operator';
}

// Validate plain data before reading it. Even the validation error must omit untrusted keys and values.
function check(valid: boolean): asserts valid {
  if (!valid) throw new TypeError('Invalid operation preview');
}

function fields(data: object, keys: string[], optional = false) {
  check(data !== null && typeof data === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(data)));
  const own = Reflect.ownKeys(data);
  check(optional || own.length === keys.length);
  for (const key of own) {
    const field = Object.getOwnPropertyDescriptor(data, key);
    check(typeof key === 'string' && keys.includes(key) && field?.enumerable === true && 'value' in field);
  }
}

function logicalId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u.test(value);
}

function values<T extends string>(list: readonly T[], valid: (value: T) => boolean): Set<T> {
  check(Array.isArray(list) && Reflect.ownKeys(list).length === list.length + 1);
  const result = new Set<T>();
  for (let i = 0; i < list.length; i++) {
    const field = Object.getOwnPropertyDescriptor(list, i);
    check(field?.enumerable === true && 'value' in field && valid(field.value));
    result.add(field.value);
  }
  return result;
}

/** Select only the device capabilities this extension supplies. No executable, account or grants. */
export interface TraitSelection {
  readonly id: string;
  readonly auth?: true;
  readonly artifactSink?: true;
  readonly notifier?: true;
  readonly mcpToolset?: readonly string[];
}

type ReadOperations<Names extends readonly string[]> = {
  readonly [K in keyof Names]: Operation & { readonly id: Names[K] };
};

type Declared<T extends TraitSelection> = {
  readonly [K in keyof T]: K extends 'id' ? T[K] : K extends 'mcpToolset' ? ReadOperations<NonNullable<T[K]>> : Operation;
};

/** Build immutable operation metadata. Host adapters supply their own modes, formats and execution. */
export function declareTraits<const T extends TraitSelection>(
  selection: T & Record<Exclude<keyof T, keyof TraitSelection>, never>,
): Declared<T> {
  fields(selection, ['id', 'auth', 'artifactSink', 'notifier', 'mcpToolset'], true);
  check(Object.hasOwn(selection, 'id') && logicalId(selection.id) && Object.keys(selection).length > 1);
  const { id } = selection;
  const operations: Record<string, string | Operation | readonly Operation[]> = { id };
  for (const [key, suffix] of [['auth', 'connect'], ['artifactSink', 'save'], ['notifier', 'send-to-self']] as const) {
    if (!Object.hasOwn(selection, key)) continue;
    check(selection[key] === true);
    const operationId = id + '.' + suffix;
    check(logicalId(operationId));
    operations[key] = Object.freeze({
      id: operationId, location: 'device', protocol: 'cli', custody: 'device', effect: 'write',
      needs: Object.freeze(key === 'artifactSink' ? ['filesystem', 'cli'] as const : ['cli'] as const),
      recovery: 'confirm',
    });
  }
  if (Object.hasOwn(selection, 'mcpToolset')) {
    const names = values(selection.mcpToolset!, logicalId);
    check(names.size > 0 && names.size === selection.mcpToolset!.length);
    operations.mcpToolset = Object.freeze([...names].map(name => Object.freeze({
      id: name, location: 'device', protocol: 'mcp', custody: 'none', effect: 'read',
      needs: Object.freeze(['runtime'] as const), recovery: 'retry',
    })));
  }
  return Object.freeze(operations) as Declared<T>;
}

/**
 * Inspect plain data. A ready entry is advisory. A real call must freshly check the caller,
 * operation, account, target and task with the Host, even after a successful preview.
 */
export function inspectOperation(operation: Operation, host: HostEvidence) {
  const keys = ['id', ...Object.keys(binding)];
  fields(operation, [...keys, 'needs', 'recovery']);
  fields(host, [...keys, 'source', 'enabled', 'available', 'environment', 'grants']);
  const { id, location, protocol, custody, effect, recovery } = operation;
  const { source, enabled, available, grants } = host;
  fields(grants, ['person', 'bot', 'routine'], true);
  check(Object.values(grants).every(value => typeof value === 'boolean'));
  // Match ToolsetIdSchema's logical ids without pulling the SDK into a standalone starter.
  for (const data of [operation, host]) {
    check(logicalId(data.id)
      && binding.location.includes(data.location) && binding.protocol.includes(data.protocol)
      && binding.custody.includes(data.custody) && binding.effect.includes(data.effect));
  }
  check(recoveries.includes(recovery) && sources.includes(source)
    && typeof enabled === 'boolean' && typeof available === 'boolean');
  const environment = values(host.environment, value => dependencies.includes(value));
  const required = values(operation.needs, value => dependencies.includes(value));
  if (protocol === 'cli') required.add('cli');
  const needs = [...required];

  const blockers: Blocker[] = [];
  const bound = id === host.id && location === host.location && protocol === host.protocol
    && custody === host.custody && effect === host.effect;
  if (!bound) blockers.push({ reason: 'binding-mismatch', resolver: 'operator' });
  if (!enabled) blockers.push({ reason: 'disabled', resolver: source === 'tenant' ? 'operator' : 'owner' });
  if (!available) blockers.push({ reason: 'unavailable', resolver: custody === 'device' ? 'owner' : 'operator' });
  for (const need of needs) {
    if (!environment.has(need)) {
      blockers.push({ reason: `missing-${need}`, resolver: location === 'device' ? 'owner' : 'operator' });
    }
  }

  function entry(from: Entry) {
    const visible = bound && Object.hasOwn(grants, from) && grants[from] === true;
    return { visible, ready: visible && blockers.length === 0 };
  }
  return {
    dryRun: true as const,
    operation: { id, location, protocol, custody, effect, recovery, needs },
    source, blockers,
    entries: { person: entry('person'), bot: entry('bot'), routine: entry('routine') },
  };
}
