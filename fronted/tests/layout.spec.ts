import { expect, test } from '@playwright/test'
import { createLayout, type PositionedNode } from '../src/lib/graphLayout'
import { localLayout } from '../src/lib/localLayout'
import type { Graph } from '../src/lib/api'

function fixture(): Graph {
  const graph: Graph = { nodes: [{ id: 'family', type: 'Family', label: '猫科' }], edges: [] }
  for (let branch = 0; branch < 2; branch++) {
    const sub = `sub-${branch}`
    graph.nodes.push({ id: sub, type: 'Subfamily', label: '亚科' })
    graph.edges.push({ source: sub, target: 'family', type: 'CHILD_OF' })
    for (let genus = 0; genus < (branch ? 8 : 2); genus++) {
      const id = `${sub}-genus-${genus}`
      graph.nodes.push({ id, type: 'Genus', label: '分类属' })
      graph.edges.push({ source: id, target: sub, type: 'CHILD_OF' })
      for (let species = 0; species < 1 + genus % 6; species++) {
        const leaf = `${id}-species-${species}`
        graph.nodes.push({ id: leaf, type: 'Species', label: '物种节点' })
        graph.edges.push({ source: leaf, target: id, type: 'CHILD_OF' })
      }
    }
  }
  return graph
}
const coords = (nodes: PositionedNode[]) => nodes.map((n) => [n.id, n.x, n.y, n.z])

test('固定种子与节点 ID 决定坐标，响应顺序不影响布局', () => {
  const graph = fixture()
  const first = createLayout(graph)
  const reversed = createLayout({ nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() })
  expect(coords(reversed.nodes)).toEqual(coords(first.nodes))
  expect(new Set(first.nodes.map(n => n.z)).size).toBe(first.nodes.length)
  expect(first.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z))).toBe(true)
})

test('大分支占用更大空间，物种相对根节点距离和尺寸存在自然变化', () => {
  const { nodes } = createLayout(fixture())
  const area = (prefix: string) => {
    const branch = nodes.filter((n) => n.id.startsWith(prefix))
    return (Math.max(...branch.map((n) => n.x)) - Math.min(...branch.map((n) => n.x))) *
      (Math.max(...branch.map((n) => n.y)) - Math.min(...branch.map((n) => n.y)))
  }
  expect(area('sub-1')).toBeGreaterThan(area('sub-0') * 1.5)
  const root = nodes.find((n) => n.type === 'Family')!
  const leaves = nodes.filter((n) => n.type === 'Species')
  const distances = leaves.map((n) => Math.hypot(n.x - root.x, n.y - root.y))
  expect(Math.max(...distances) / Math.min(...distances)).toBeGreaterThan(2)
  expect(new Set(leaves.map((n) => n.radius)).size).toBe(leaves.length)
})

test('新增物种只调整邻近区域，远端和用户拖动过的位置保持不变', () => {
  const graph = fixture()
  const original = createLayout(graph)
  const remote = original.nodes.find((n) => n.id === 'sub-0-genus-0-species-0')!
  remote.x += 43
  remote.y += 19
  const expanded: Graph = {
    nodes: [...graph.nodes, { id: 'new-species', type: 'Species', label: '新物种' }],
    edges: [...graph.edges, { source: 'new-species', target: 'sub-1-genus-0', type: 'CHILD_OF' }],
  }
  const updated = createLayout(expanded, original.nodes, graph)
  expect(updated.nodes.find((n) => n.id === remote.id)).toMatchObject({ x: remote.x, y: remote.y })
  const genus = updated.nodes.find((n) => n.id === 'sub-1-genus-0')!
  const added = updated.nodes.find((n) => n.id === 'new-species')!
  expect(Math.hypot(genus.x - added.x, genus.y - added.y)).toBeLessThan(180)
  expect(coords(createLayout(expanded, updated.nodes, expanded).nodes)).toEqual(coords(updated.nodes))
  const collapsed = createLayout(graph, updated.nodes, expanded)
  expect(collapsed.nodes.find((n) => n.id === remote.id)).toMatchObject({ x: remote.x, y: remote.y })
})

test('添加和移除搜索地区时保留所有分类节点的手动位置', () => {
  const graph = fixture()
  const original = createLayout(graph)
  const leaf = original.nodes.find(node => node.type === 'Species')!
  leaf.x += 120
  const region: Graph = {
    nodes: [...graph.nodes, { id: 'country', type: 'Country', label: '中国' }],
    edges: [...graph.edges, { source: leaf.id, target: 'country', type: 'REPORTED_IN' }],
  }
  const expanded = createLayout(region, original.nodes, graph)
  expect(coords(expanded.nodes.filter(node => node.type !== 'Country'))).toEqual(coords(original.nodes))
  expect(coords(createLayout(graph, expanded.nodes, region).nodes)).toEqual(coords(original.nodes))
})

function localFixture(count: number): Graph {
  const graph: Graph = { centerId: 'center', nodes: [{ id: 'center', label: '中心物种', type: 'Species' }], edges: [] }
  for (let i = 0; i < count; i++) {
    const id = 'region-' + i
    graph.nodes.push({ id, label: id, type: 'Country' })
    graph.edges.push({ source: 'center', target: id, type: 'REPORTED_IN' })
  }
  return graph
}

test('局部子图的前后跨度与水平、垂直跨度相近，节点分布在不同半径', () => {
  for (const count of [6, 14, 46, 190]) {
    const graph = localFixture(count)
    const { nodes } = localLayout(graph, [])
    const span = (axis: 'x' | 'y' | 'z') => {
      const values = nodes.map(n => n[axis])
      return Math.max(...values) - Math.min(...values)
    }
    expect(span('z')).toBeGreaterThan(.65 * Math.max(span('x'), span('y')))
    expect(nodes.some(n => n.z > 0)).toBe(true)
    expect(nodes.some(n => n.z < 0)).toBe(true)
    const radii = nodes.filter(n => n.id !== graph.centerId).map(n => Math.hypot(n.x, n.y, n.z))
    expect(Math.min(...radii)).toBeLessThan(.9 * Math.max(...radii))
    graph.edges.reverse()
    expect(coords(localLayout(graph, []).nodes)).toEqual(coords(nodes))
  }
})

test('局部子图从分支所在深度向前后展开，保留原有节点的三维位置', () => {
  const graph = localFixture(14)
  const initial = localLayout(graph, []).nodes
  const hub = initial.find(n => n.id === 'region-0')!
  hub.x += 30
  hub.z = 250
  const positions = (nodes: PositionedNode[]) => new Map(nodes.map(({ id, x, y, z }) => [id, [x, y, z]]))
  const before = positions(initial)
  for (let i = 0; i < 8; i++) {
    const id = 'species-' + i
    graph.nodes.push({ id, label: id, type: 'Species' })
    graph.edges.push({ source: id, target: hub.id, type: 'REPORTED_IN' })
  }
  const expanded = localLayout(graph, initial).nodes
  expect(positions(expanded.filter(n => before.has(n.id)))).toEqual(before)
  const added = expanded.filter(n => !before.has(n.id))
  expect(added.some(n => n.z > hub.z + 60)).toBe(true)
  expect(added.some(n => n.z < hub.z - 60)).toBe(true)
  expect(positions(localLayout(localFixture(14), expanded).nodes)).toEqual(before)
})
