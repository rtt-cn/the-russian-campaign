"use strict"

// node tests/move.test.js

const assert = require("node:assert/strict")
const S = require("../state.js")
const M = require("../move.js")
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

function fresh(weather, phase) {
	const state = S.newState("move-test")
	state.weather = weather || "晴朗"
	state.phase = phase || "德军第一次行动 · 移动"
	return state
}

test("移动力：天气修正", () => {
	const state = fresh("晴朗")
	const piece = S.newPiece(state, "德国/ge_87(41).svg", 0, 0)
	assert.equal(M.allowance(state, piece), 7)
	state.weather = "轻泥泞"
	assert.equal(M.allowance(state, piece), 4)
	state.weather = "泥泞"
	assert.equal(M.allowance(state, piece), 2)
	state.weather = "降雪"
	assert.equal(M.allowance(state, piece), 4)
})

test("移动力：第二次行动限制", () => {
	const state = fresh("晴朗", "德军第二次行动 · 移动")
	const armor = S.newPiece(state, "德国/ge_87(41).svg", 0, 0)
	const infantry = S.newPiece(state, "德国/ge_44(11).svg", 0, 0)
	assert.equal(M.allowance(state, armor), 4, "装甲晴天上限 4")
	assert.equal(M.allowance(state, infantry), 0, "步兵第二次行动不能动")
	state.weather = "降雪"
	assert.equal(M.allowance(state, armor), 1)
	state.weather = "泥泞"
	assert.equal(M.allowance(state, armor), 0)
})

test("移动力：苏联机动部队与 Stavka", () => {
	const state = fresh("晴朗", "苏军第一次行动 · 移动")
	const tank = S.newPiece(state, "苏联/ru_35(10).svg", 0, 0)
	assert.equal(M.allowance(state, tank), 5)
	state.phase = "苏军第二次行动 · 移动"
	assert.equal(M.allowance(state, tank), 2)
	const stavka = S.newPiece(state, "苏联/ru_stavka.svg", 0, 0)
	state.phase = "苏军第一次行动 · 移动"
	assert.equal(M.allowance(state, stavka), 0)
	state.phase = "苏军第二次行动 · 移动"
	assert.equal(M.allowance(state, stavka), 7)
})

test("ZOC：起点在敌方控制区时第二次行动不能移动", () => {
	const state = fresh("晴朗", "德军第一次行动 · 移动")
	const german = S.newPiece(state, "德国/ge_87(41).svg", 20, 20)
	const soviet = S.newPiece(state, "苏联/ru_43(19).svg", 21, 20)
	state.pieces.push(german, soviet)
	assert.ok(Object.keys(M.routes(state, german)).length > 0, "第一次行动起点在 ZOC 仍可移动")
	state.phase = "德军第二次行动 · 移动"
	assert.equal(Object.keys(M.routes(state, german)).length, 0)
})

test("Kerch 海峡：KK19/KK20 特例", () => {
	const a = H.fromLabel("KK19")
	const b = H.fromLabel("KK20")
	assert.equal(M.kerch(a, b), true)
	assert.equal(M.kerch(b, a), true)
	assert.equal(M.kerch(H.fromLabel("KK19"), H.fromLabel("JJ19")), false)
})

test("堆叠：上限 6", () => {
	const state = fresh()
	const heavy = S.newPiece(state, "苏联/ru_43(19).svg", 5, 5)
	const light = S.newPiece(state, "苏联/ru_35(10).svg", 5, 5)
	state.pieces.push(heavy, light)
	assert.equal(M.fitsStack(state, "苏联/ru_43(19).svg", { q: 5, r: 5 }), false, "3+2+3 > 6")
	assert.equal(M.fitsStack(state, "苏联/ru_35(10).svg", { q: 5, r: 5 }), false, "3+2+2 > 6")
	assert.equal(M.fitsStack(state, "工人/wk_moscow.svg", { q: 5, r: 5 }), true, "工人重量 0")
})

test("铁路移动：限次与可达", () => {
	const state = fresh("晴朗", "德军第一次行动 · 移动")
	// 找一个德军控制、有铁路的格
	const label = [...D.INITIAL_RAIL_OWNER.entries()].find(([, owner]) => owner === "德方")[0]
	const hex = H.fromLabel(label)
	const piece = S.newPiece(state, "德国/ge_34(10).svg", hex.q, hex.r)
	state.pieces.push(piece)
	state.railOwners[label] = "德方"
	assert.equal(M.railLimit(state, false), 6)
	assert.equal(M.railLimit(state, true), 5)
	state.weather = "降雪"
	assert.equal(M.railLimit(state, false), 3)
})

test("海运：波罗的海与黑海限制", () => {
	const state = fresh("晴朗", "德军第一次行动 · 移动")
	const piece = S.newPiece(state, "德国/ge_34(10).svg", ...(() => {
		const hex = H.fromLabel("E10")
		return [hex.q, hex.r]
	})())
	state.pieces.push(piece)
	const targets = M.seaTargets(state, piece, false)
	assert.ok(targets.size > 0, "港口出发应有海运目标")
	for (const [label, chance] of targets) {
		assert.ok(chance >= 3 && chance <= 6)
		assert.ok(!D.isWater(label))
	}
})

if (failures) {
	console.error(failures + " move test(s) failed")
	process.exit(1)
}
console.log("All move tests passed")
