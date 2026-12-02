"use strict"

// node tests/reinforce.test.js

const assert = require("node:assert/strict")
const S = require("../state.js")
const R = require("../reinforce.js")
const H = require("../hex.js")
const D = require("../data.js")

let failures = 0
function test(name, fn) {
	try {
		fn()
		console.log("PASS " + name)
	} catch (error) {
		failures++
		console.error("FAIL " + name)
		console.error(error && error.stack || error)
	}
}

function fresh(seed) {
	const state = S.newState(seed || "reinforce-test")
	state.guidedSetup = false
	state.weather = "晴朗"
	state.year = 1942
	state.round = 2
	state.period = 3
	state.phase = "德军第一次行动 · 增援（1）"
	return state
}

test("入场区：苏联东边界 / 轴西西边界", () => {
	const state = fresh()
	const east = R.entryZone(state, "苏联/ru_43(19).svg", null)
	assert.ok(east.allowed.length > 0)
	for (const label of east.allowed) {
		const hex = H.fromLabel(label)
		assert.equal(hex.r, 0, label)
		assert.notEqual(D.terrainText(label), "水域")
	}
	const west = R.entryZone(state, "德国/ge_34(10).svg", null)
	assert.ok(west.allowed.length > 0)
	for (const label of west.allowed) {
		const hex = H.fromLabel(label)
		assert.equal(hex.r, 30 + (hex.q & 1), label)
	}
})

test("入场区：城市未被敌占 → 只允许该城", () => {
	const state = fresh()
	const zone = R.entryZone(state, "苏联/ru_43(19).svg", "R09")
	assert.deepEqual(zone.allowed, ["R09"])
	state.cityOwners.R09 = "德方"
	const fallback = R.entryZone(state, "苏联/ru_43(19).svg", "R09")
	assert.ok(fallback.allowed.length > 1, "城市被敌占应回退边界")
})

test("投降：罗马尼亚（BB31 苏控）/ 芬兰（B14 苏控）", () => {
	const state = fresh()
	state.cityOwners.BB31 = "苏方"
	R.checkSurrenders(state)
	assert.equal(R.hasSurrendered(state, "罗马尼亚/rum_22(4).svg"), true)
	state.cityOwners.B14 = "苏方"
	R.checkSurrenders(state)
	assert.equal(R.hasSurrendered(state, "芬兰/fi_23(2).svg"), true)
})

test("投降：匈牙利区 5 个苏军单位", () => {
	const state = fresh()
	const hexes = ["Q30", "R29", "S28", "T31", "U30"].map(H.fromLabel)
	for (const hex of hexes) state.pieces.push(S.newPiece(state, "苏联/ru_43(19).svg", hex.q, hex.r))
	R.checkSurrenders(state)
	assert.equal(R.hasSurrendered(state, "匈牙利/hu_22(3).svg"), true)
})

test("轴心补充：1942 晴朗生成配额", () => {
	const state = fresh()
	state.casualties.push("德国/ge_44(11).svg", "德国/ge_44(12).svg", "德国/ge_87(41).svg")
	R.axisReplacement(state)
	assert.equal(state.replacementWindows.length, 1)
	const window = state.replacementWindows[0]
	assert.equal(window.axisQuotas["4-4 步兵"], 1)
	assert.equal(window.axisQuotas["装甲"], 0, "未控制 QQ07/PP13/AA29")
	assert.equal(window.axisQuotas["3-4 步兵"], 0, "没有 3-4 步兵伤亡")
	assert.ok(window.limit >= 1)
})

test("苏联补充：工人值 + 成本表", () => {
	const state = fresh()
	state.phase = "苏军第一次行动 · 补充"
	state.year = 1943
	state.period = 2
	state.cityOwners.R09 = "苏方"
	state.pieces.push(S.newPiece(state, "工人/wk_moscow.svg", 17, 8))
	state.pieces.push(S.newPiece(state, "工人/wk_kiev.svg", 22, 18))
	R.russianReplacement(state)
	const window = state.replacementWindows[0]
	assert.equal(window.standardRussian, true)
	assert.equal(window.limit, 3 + 2, "1943 年 3-4 月工人值未翻倍")
	assert.equal(window.costs["苏联/ru_43(19).svg"], 4)
	assert.equal(window.costs["苏联/ru_35(10).svg"], 3)
})

test("游击队部署格：苏联领土、城市或铁路、非敌 ZOC", () => {
	const state = fresh()
	const cells = R.partisanCells(state)
	assert.ok(cells.length > 0)
	for (const label of cells) {
		assert.equal(D.SOVIET_TERRITORY.has(label), true, label)
		assert.ok(D.isCity(label) || D.hasRail(label), label)
	}
})

test("换装候选：按前缀筛选", () => {
	const state = fresh()
	state.pieces.push(S.newPiece(state, "德国/ge_44(11).svg", 10, 10))
	state.pieces.push(S.newPiece(state, "德国/ge_44(12).svg", 10, 11))
	state.pieces.push(S.newPiece(state, "德国/ge_87(41).svg", 10, 12))
	state.reinforcementChoices.push("换装|ge_44(|苏联/ru_43(19).svg")
	const candidates = R.candidates(state)
	assert.equal(candidates.length, 2)
	for (const piece of candidates) assert.ok(piece.asset.startsWith("德国/ge_44("))
})

if (failures) {
	console.error(failures + " reinforce test(s) failed")
	process.exit(1)
}
console.log("All reinforce tests passed")
