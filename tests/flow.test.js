"use strict"

// node tests/flow.test.js

const assert = require("node:assert/strict")
const R = require("../rules.js")
const S = require("../state.js")
const P = require("../phase.js")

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

test("17 个阶段顺序", () => {
	assert.equal(P.PHASES.length, 17)
	assert.equal(P.PHASES[0], "德军第一次行动 · 补充（每年）")
	assert.equal(P.PHASES[3], "德军第一次行动 · 战斗")
	assert.equal(P.PHASES[16], "回合结束")
})

test("天气：1–2 月固定降雪、5–6 月晴朗", () => {
	const state = S.newState("weather")
	state.period = 1
	P.setWeather(state)
	assert.equal(state.weather, "降雪")
	state.period = 3
	P.setWeather(state)
	assert.equal(state.weather, "晴朗")
	state.period = 2
	P.setWeather(state)
	assert.ok(["晴朗", "轻泥泞", "泥泞", "降雪"].includes(state.weather))
})

test("走完一个完整回合：阶段推进到第 2 回合", () => {
	const state = R.setup("flow-test")
	state.pendingDeployment = []
	state.active = "Axis"
	R.action(state, state.active, "end_phase", null) // 布置结束
	assert.equal(state.phase, "德军第一次行动 · 补充（每年）")
	assert.equal(state.weather, "晴朗", "第 1 回合为 5–6 月")
	let guard = 0
	while (state.round === 1 && guard++ < 40) {
		if (state.choosingStackLosses) throw new Error("意外的超堆叠")
		R.action(state, state.active, "end_phase", null)
	}
	assert.equal(state.round, 2)
	assert.equal(state.phase, "德军第一次行动 · 补充（每年）")
	assert.equal(state.weather, "晴朗", "第 2 回合为 7–8 月")
})

test("增援：第 2 回合 7–8 月德军增援入场", () => {
	const state = R.setup("flow-reinforce")
	state.pendingDeployment = []
	state.active = "Axis"
	R.action(state, state.active, "end_phase", null)
	let guard = 0
	while (state.round === 1 && guard++ < 40) R.action(state, state.active, "end_phase", null)
	// 第 2 回合：德军补充 → 增援（1）
	R.action(state, state.active, "end_phase", null)
	assert.equal(state.phase, "德军第一次行动 · 增援（1）")
	assert.ok(state.pendingDeployment.length > 0, "7–8 月应有德军增援")
})

test("胜负：德占莫斯科 / 苏占柏林", () => {
	const state = S.newState("victory")
	state.guidedSetup = false
	state.cityOwners.R09 = "德方"
	P.checkVictory(state)
	assert.equal(state.winner, "轴心国")

	const state2 = S.newState("victory2")
	state2.guidedSetup = false
	state2.cityOwners.E31 = "苏方"
	P.checkVictory(state2)
	assert.equal(state2.winner, "苏联")
})

test("孤立：无补给路径的部队被消灭", () => {
	const state = R.setup("isolation")
	state.pendingDeployment = []
	state.guidedSetup = false
	state.phase = "苏军第二次行动 · 战斗"
	state.weather = "晴朗"
	// 一个远离补给网、无城市的苏军单位
	const piece = S.newPiece(state, "苏联/ru_43(19).svg", 0, 0)
	state.pieces = [piece]
	P.resolveIsolation(state, "苏方")
	assert.equal(state.pieces.includes(piece), false)
	assert.ok(state.casualties.includes("苏联/ru_43(19).svg"))
})

test("确定性：同一 seed 与操作序列得到相同状态", () => {
	const run = () => {
		const state = R.setup("determinism")
		state.pendingDeployment = []
		state.active = "Axis"
		R.action(state, state.active, "end_phase", null)
		let guard = 0
		while (state.round === 1 && guard++ < 40) R.action(state, state.active, "end_phase", null)
		return JSON.stringify(state)
	}
	assert.equal(run(), run())
})

if (failures) {
	console.error(failures + " flow test(s) failed")
	process.exit(1)
}
console.log("All flow tests passed")
