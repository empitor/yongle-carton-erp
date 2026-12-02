// 基础不放业务（module-core-clean.test.ts）取字段回归的样例：虚构源码和该报的导出。这份是类型那几组（Pick/Omit、引用链、
// 看不懂的类型写法），zod 的 .pick/.omit 和掩码那几组在 module-core-clean-zod-cases.ts。
// 一个样例逐行写源码，hits 是 [行号, 导出名, 别的模块（默认客户产品订单）]；全部按 modules/core/shared/sample.ts 查。

/** 该报的一条：[行号, 导出名, 别的模块] */
export type Hit = [line: number, name: string, owner?: string];
export type StructureCase = { title: string; samples: { code: string[]; hits: Hit[] }[] };

/** 写在第一行前面：zod 从 'zod' 导入，.pick/.omit 才证明得了是 Zod 的掩码方法 */
export const Z = "import { z } from 'zod'; ";
export const RAW = Z + 'const raw = z.object({ customerId: z.number(), id: z.number() });';

export const typeCases: StructureCase[] = [
  {
    title: '回归：Pick/Omit 的键类型经本地字面量类型别名展开，展不开的按全部字段保守算',
    samples: [{
      code: [
        'type Raw = { customerId: number; id: number };',
        "type Keys = 'id';",
        "type Biz = ('customerId');",
        'export type PickedSafe = Pick<Raw, Keys>;',
        'export type OmittedSafe = Omit<Raw, Biz>;',
        'export type PickedBiz = Pick<Raw, Keys | Biz>;',
        'export type OmittedStill = Omit<Raw, Keys>;',
        'export type Imported = Pick<Raw, ImportedKeys>;',
        'type Loop = Loop | Keys;',
        'export type Looped = Pick<Raw, Loop>;',
        "type Generic<K = 'id'> = K;",
        'export type FromGeneric = Pick<Raw, Generic>;',
      ],
      hits: [[6, 'PickedBiz'], [7, 'OmittedStill'], [8, 'Imported'], [10, 'Looped'], [12, 'FromGeneric']],
    }],
  },
  {
    title: '回归：同一结构里兄弟位置再次引用同一个本地声明，照样取到字段',
    samples: [{
      code: [
        'type Raw = { customerId: number; id: number };',
        "export type TypeTwice = { a: Pick<Raw, 'id'>; b: Raw };",
        "export type UnionTwice = Omit<Raw, 'customerId'> | Raw;",
        "type Narrow = Omit<Raw, 'customerId'>;",
        'export interface HeritageTwice extends Narrow, Raw {}',
        Z + 'const raw = z.object({ customerId: z.number(), id: z.number() });',
        'export const zodTwice = z.object({ a: raw.pick({ id: true }), b: raw });',
        'const shape = { customerId: z.number(), id: z.number() };',
        'export const shapeTwice = z.object({ a: z.object(shape).pick({ id: true }), b: z.object(shape) });',
        "export type InferTwice = { a: Pick<z.infer<typeof raw>, 'id'>; b: z.infer<typeof raw> };",
      ],
      hits: [[2, 'TypeTwice'], [3, 'UnionTwice'], [5, 'HeritageTwice'], [7, 'zodTwice'], [9, 'shapeTwice'], [10, 'InferTwice']],
    }],
  },
  {
    title: '回归：引用链回到自己的递归结构停得下来，里面的业务字段照样报',
    samples: [{
      code: [
        'export type A = { next: A; customerId: number };',
        'type Left = { right: Right };',
        'type Right = { left: Left; supplierId: number };',
        'export type Ring = Left;',
        'export type Tree = { kids: Tree[]; id: number };',
        'export const lazyNode = z.object({ next: z.lazy(() => lazyNode), orderId: z.number() });',
        'const loop = { ...loop, productId: z.number() };',
        'export const spreadLoop = z.object(loop);',
        'export interface Chain extends Chain { voucherNo: string }',
        'export interface Wrapped extends Readonly<Wrapped> { botName: string }',
      ],
      hits: [[1, 'A'], [4, 'Ring', '采购库存'], [6, 'lazyNode'], [8, 'spreadLoop'], [9, 'Chain', '财务'], [10, 'Wrapped', '收件箱']],
    }],
  },
  {
    title: '回归：接口 extends 工具类型和类型别名里一样展开，Pick/Omit 掉的字段不报',
    samples: [{
      code: [
        'type Raw = { customerId: number; id: number };',
        "export interface OmitIt extends Omit<Raw, 'id'> {}",
        "export interface PickIt extends Pick<Raw, 'customerId'> {}",
        'export interface ReadonlyIt extends Readonly<Raw> {}',
        'export interface PartialIt extends Partial<Raw> {}',
        'export interface RequiredIt extends Required<Raw> {}',
        "export interface Nested extends Readonly<Pick<Raw, 'customerId'>> {}",
        "export interface OmitGone extends Omit<Raw, 'customerId'> {}",
        "export interface PickSafe extends Pick<Raw, 'id'> {}",
        "type Biz = 'customerId';",
        'export interface OmitByAlias extends Omit<Raw, Biz> {}',
      ],
      hits: [[2, 'OmitIt'], [3, 'PickIt'], [4, 'ReadonlyIt'], [5, 'PartialIt'], [6, 'RequiredIt'], [7, 'Nested']],
    }],
  },
  {
    title: '回归：Pick/Omit 的键是泛型形参、映射类型的键时，不拿同名的文件级别名展开',
    samples: [{
      code: [
        'type Raw = { id: number; customerId: number };',
        "type Keys = 'customerId';",
        'export type Payload<Keys extends keyof Raw> = Omit<Raw, Keys>;',
        "export type Mixed<Keys extends keyof Raw> = Omit<Raw, Keys | 'id'>;",
        'export interface Held<Keys extends keyof Raw> { value: Omit<Raw, Keys> }',
        'export interface Extended<Keys extends keyof Raw> extends Omit<Raw, Keys> {}',
        'export type Mapped = { [Keys in keyof Raw]: Omit<Raw, Keys> };',
        'export type Plain = Omit<Raw, Keys>;',
      ],
      hits: [[3, 'Payload'], [4, 'Mixed'], [5, 'Held'], [6, 'Extended'], [7, 'Mapped']],
    }],
  },
  {
    title: '回归：Pick/Omit 只在是内置工具类型、字段确实挂在那个顶层键下时收窄',
    samples: [
      {
        code: [
          'type Raw = { customerId: number; id: number };',
          'type Box<T> = { id: T };',
          "export type BoxPick = Pick<Box<Raw>, 'id'>;",
          "export type ArrayPick = Pick<Raw[], 'at'>;",
          "const k = 'id';",
          'type Keyed = { [k]: Raw };',
          "export type ComputedPick = Pick<Keyed, 'id'>;",
          "type Mapped = { [K in 'id']: Raw };",
          "export type MappedPick = Pick<Mapped, 'id'>;",
          Z + 'const raw = z.object({ customerId: z.number(), id: z.number() });',
          "export type ShapePick = Pick<typeof raw, 'shape'>;",
          'export const computedZod = z.object({ [k]: raw }).pick({ id: true });',
        ],
        hits: [[3, 'BoxPick'], [4, 'ArrayPick'], [7, 'ComputedPick'], [9, 'MappedPick'], [11, 'ShapePick'], [12, 'computedZod']],
      },
      {
        code: ['type Raw = { customerId: number; id: number };', 'type Omit<T, K> = T;', "export type LocalOmit = Omit<Raw, 'customerId'>;"],
        hits: [[3, 'LocalOmit']],
      },
      {
        code: ["import type { Pick } from './my-types';", 'type Raw = { customerId: number; id: number };', "export type ImportedPick = Pick<Raw, 'id'>;"],
        hits: [[3, 'ImportedPick']],
      },
    ],
  },
  {
    title: '回归：Pick/Omit 套 z.infer<typeof x>，x 证明得了是 Zod 对象结构（没写类型、没有 as、z 从 zod 导入）才按键收窄',
    samples: [
      {
        code: [
          RAW,
          "export type Proven = Pick<z.infer<typeof raw>, 'id'>;",
          'const asserted = z.object({ id: z.number() }) as unknown as z.ZodObject<{ id: z.ZodNumber; customerId: z.ZodNumber }>;',
          "export type ViaAs = Pick<z.infer<typeof asserted>, 'id'>;",
          'const annotated: z.ZodObject<{ id: z.ZodNumber; customerId: z.ZodNumber }> = z.object({ id: z.number() });',
          "export type ViaAnnotation = Pick<z.input<typeof annotated>, 'id'>;",
          'const listed = raw.array();',
          "export type ViaArray = Pick<z.output<typeof listed>, 'length'>;",
        ],
        hits: [[4, 'ViaAs'], [6, 'ViaAnnotation'], [8, 'ViaArray']],
      },
      {
        code: ["import { z } from './my-zod';", 'const raw = z.object({ customerId: z.number(), id: z.number() });', "export type Fake = Pick<z.infer<typeof raw>, 'id'>;"],
        hits: [[3, 'Fake']],
      },
    ],
  },
  {
    title: '回归：看不懂的类型写法（下标、条件类型、函数类型、索引签名、方法参数）里出现的类型都算，按键收窄也不去掉；访问器的名字算字段',
    samples: [{
      code: [
        'type Holder = { item: { customerId: number }; id: number };',
        "export type Indexed = Holder['item'];",
        'type Raw = { customerId: number; id: number };',
        'export type Conditional<T> = T extends string ? Raw : never;',
        'export type Loader = () => Raw;',
        'export type Saver = (input: Raw) => void;',
        'export interface Indexing { [key: string]: Raw }',
        'export interface Service { save(input: Raw): void }',
        "export type PickIndexed = Pick<{ id: Holder['item'] }['id'], 'id'>;",
        'export type Plain = (input: string) => number;',
        'export interface Accessor { get customerId(): number; set orderId(v: number) }',
      ],
      hits: [[2, 'Indexed'], [4, 'Conditional'], [5, 'Loader'], [6, 'Saver'], [7, 'Indexing'], [8, 'Service'], [9, 'PickIndexed'], [11, 'Accessor']],
    }],
  },
  {
    title: '回归：映射类型和 Record 的键、同名接口合并的几处、类型参数的约束和默认值都算字段；keyof 只是键名不算',
    samples: [{
      code: [
        "export type MappedKeys = { [K in 'customerId']: number };",
        'type Raw = { customerId: number; id: number };',
        'export type MappedOver = { [K in keyof Raw]: string };',
        "export type Recorded = Record<'orderId' | 'id', number>;",
        'export interface Merged { supplierId: number }',
        'export interface Merged { id: number }',
        'export type Constrained<T extends Raw> = T;',
        'export type Defaulted<T = Raw> = T;',
        'export type KeyNames = keyof Raw;',
        'export type Safe = Record<string, number>;',
        "export type RenamedMapped = { [K in 'id' as 'customerId']: number };",
        "export type CondMapped = { [K in 'id' as K extends 'id' ? 'customerId' : never]: number };",
        "export type TplMapped = { [K in 'id' as `${K}_customer`]: number };",
        "const computedField = 'customerId';",
        'export type ComputedKeyType = { [computedField]: number };',
        "type Part = 'cus';",
        'export type JoinedMapped = { [K in Part as `${K}tomerId`]: number };',
        'type Rename<T extends string> = `${T}tomerId`;',
        'export type AliasedMapped = { [K in Part as Rename<K>]: number };',
        "export type CondFilteredSafe = { [K in 'id' as K extends 'customerId' ? K : never]: number };",
        "export type ParenCondMapped = { [K in 'id' | 'slug' as (K) extends 'id' ? 'customerId' : never]: number };",
        "export type TupleCondMapped = { [K in 'cus' as [K] extends ['cus'] ? `${K}tomerId` : never]: number };",
        "export type UnionTupleCondMapped = { [K in 'cus' | 'slug' as [K] extends ['cus'] ? `${K}tomerId` : never]: number };",
        "export type NeverCondMapped = { [K in 'id' as never extends 'id' ? 'customerId' : never]: number };",
      ],
      hits: [
        [1, 'MappedKeys'], [3, 'MappedOver'], [4, 'Recorded'], [5, 'Merged', '采购库存'], [7, 'Constrained'], [8, 'Defaulted'],
        [11, 'RenamedMapped'], [12, 'CondMapped'], [13, 'TplMapped'], [15, 'ComputedKeyType'],
        [17, 'JoinedMapped'], [19, 'AliasedMapped'], [21, 'ParenCondMapped'], [22, 'TupleCondMapped'],
        [23, 'UnionTupleCondMapped'], [24, 'NeverCondMapped'],
      ],
    }],
  },
];
