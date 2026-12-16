import type { GraphNode } from './api'

export interface PromptContext {
  nodes?: GraphNode[]
  selectedNodeId?: string
  graphMode?: string
}

function shuffle<T>(items: readonly T[]): T[] {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = arr[i]!
    arr[i] = arr[j]!
    arr[j] = tmp
  }
  return arr
}

function uniqueStrings(items: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

function buildSelectedPool(selected: GraphNode | undefined, species: GraphNode[]): string[] {
  if (!selected) return []

  if (selected.type === 'Species') {
    const others = shuffle(species.filter(s => s.id !== selected.id))
    const pool = [
      `${selected.label}在哪些国家和地区有分布？`,
      `在地球上看看${selected.label}的分布`,
      `${selected.label}属于哪个属和亚科？`,
    ]
    if (others[0]) {
      pool.push(
        `${selected.label}和${others[0].label}在分类上是什么亲戚关系？`,
        `对比一下${selected.label}和${others[0].label}的分布与保护状态`,
      )
    }
    return uniqueStrings(pool)
  }

  if (selected.type === 'Genus') {
    return uniqueStrings([
      `${selected.label}有哪些物种？`,
      `${selected.label}下各物种的保护状态如何？`,
      `${selected.label}在猫科分类树中属于哪个亚科？`,
    ])
  }

  if (selected.type === 'Subfamily') {
    return uniqueStrings([
      `${selected.label}包含哪些属和物种？`,
      `${selected.label}下有哪些处于濒危或易危状态的物种？`,
    ])
  }

  return []
}

function buildModePool(mode: string, species: GraphNode[], genera: GraphNode[]): string[] {
  const s = shuffle(species)
  const g = shuffle(genera)
  const s1 = s[0]?.label
  const s2 = s[1]?.label
  const s3 = s[2]?.label
  const s4 = s[3]?.label
  const g1 = g[0]?.label
  const g2 = g[1]?.label

  const pool: string[] = []

  switch (mode) {
    case 'geography':
      if (s1) pool.push(`${s1}在哪里有分布？`)
      if (s2) pool.push(`在地球上看看${s2}的分布`)
      else if (s1) pool.push(`在地球上看看${s1}的分布`)
      pool.push(
        '中国和印度有哪些共同分布的猫科动物？',
        '南美洲分布着哪些野生猫科动物？',
        '非洲有哪些代表性的猫科动物？',
        '哪些猫科动物的分布跨越多个大洲？',
      )
      break

    case 'conservation':
      pool.push('哪些猫科动物处于濒危或易危状态？')
      if (s1 && s2 && s3) {
        pool.push(`对比一下${s1}、${s2}和${s3}的分布与保护状态`)
      } else if (s1 && s2) {
        pool.push(`对比一下${s1}和${s2}的分布与保护状态`)
      }
      pool.push(
        '濒危（EN）级别的猫科动物有哪些？',
        '易危（VU）的猫科动物主要分布在哪些地区？',
      )
      if (s4) pool.push(`${s4}的保护状态和分布范围如何？`)
      else if (s1) pool.push(`${s1}的保护状态和分布范围如何？`)
      break

    case 'association':
      if (s1 && s2) {
        pool.push(
          `${s1}和${s2}在分类上是什么亲戚关系？`,
          `对比一下${s1}和${s2}的分布与保护状态`,
        )
      }
      pool.push(
        '哪些猫科动物的分布国家重叠较多？',
        '名字里带“豹”的猫科动物都在豹属吗？',
      )
      if (g1) pool.push(`${g1}有哪些物种？`)
      break

    case 'taxonomy':
    default:
      if (g1) pool.push(`${g1}有哪些物种？`)
      if (g2) pool.push(`${g2}有哪些物种？`)
      if (s1 && s2) pool.push(`${s1}和${s2}在分类上是什么亲戚关系？`)
      pool.push(
        '名字里带“豹”的猫科动物都在豹属吗？',
        '豹亚科和猫亚科有什么区别？',
        '猫科里有哪些只包含单一物种的属？',
      )
      if (s3) pool.push(`介绍一下${s3}的分类地位`)
      else if (s1) pool.push(`介绍一下${s1}的分类地位`)
      break
  }

  return uniqueStrings(pool)
}

const GENERAL_FALLBACK_PROMPTS = [
  '名字里带“豹”的猫科动物都在豹属吗？',
  '中国和印度有哪些共同分布的猫科动物？',
  '哪些猫科动物处于濒危或易危状态？',
  '豹亚科和猫亚科有什么区别？',
  '南美洲分布着哪些野生猫科动物？',
  '非洲有哪些代表性的猫科动物？',
  '哪些猫科动物的分布跨越多个大洲？',
  '猫科里有哪些只包含单一物种的属？',
  '濒危（EN）级别的猫科动物有哪些？',
  '在保护图谱中查看濒危猫科物种',
]

function orderPool(pool: readonly string[], prevSet: Set<string>): string[] {
  const fresh = shuffle(pool.filter(item => !prevSet.has(item)))
  const repeat = shuffle(pool.filter(item => prevSet.has(item)))
  return [...fresh, ...repeat]
}

export function buildDynamicPrompts(
  ctx: PromptContext,
  previous: string[] = [],
  count = 4,
): string[] {
  const nodes = ctx.nodes ?? []
  const species = nodes.filter(n => n.type === 'Species')
  const genera = nodes.filter(n => n.type === 'Genus')
  const selected = ctx.selectedNodeId
    ? nodes.find(n => n.id === ctx.selectedNodeId)
    : undefined

  const prevSet = new Set(previous)
  const selectedPool = orderPool(buildSelectedPool(selected, species), prevSet)
  const modePool = orderPool(buildModePool(ctx.graphMode ?? 'taxonomy', species, genera), prevSet)
  const fallbackPool = orderPool(GENERAL_FALLBACK_PROMPTS, prevSet)

  const picked: string[] = []
  const seen = new Set<string>()
  const pushOne = (item: string) => {
    if (picked.length >= count || seen.has(item)) return false
    seen.add(item)
    picked.push(item)
    return true
  }

  // Up to 2 prompts anchored on the currently selected node
  let selectedCount = 0
  for (const item of selectedPool) {
    if (selectedCount >= 2 || picked.length >= count) break
    if (pushOne(item)) selectedCount++
  }

  for (const item of modePool) {
    if (picked.length >= count) break
    pushOne(item)
  }

  for (const item of fallbackPool) {
    if (picked.length >= count) break
    pushOne(item)
  }

  // Allow remaining selectedPool items if still short
  for (const item of selectedPool) {
    if (picked.length >= count) break
    pushOne(item)
  }

  return picked
}
