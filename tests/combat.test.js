"use strict"

// node tests/combat.test.js

const assert = require("node:assert/strict")
const S = require("../state.js")
const C = require("../combat.js")
const H = require("../hex.js")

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
	const state = S.newState(seed || "combat-test")
	state.phase = "德军第一次行动 · 战斗"
	state.weather = "晴朗"
	state.year = 1941
	state.round = 1
	return state
}

function battleOf(state, target, attackers) {
	return {
		target,
		otherTargets: [],
		attacksAt: {},
		attackers: attackers.map(piece => piece.id),
		hq: null,
		result: null,
		resolvedColumn: -1,
		roll: 0,
		loseAttack: false,
		loseDefense: false,
		retreat: [],
		done: false,
		attackOrigins: [],
	}
}

function duel(state, germanAsset, sovietAsset, targetLabel) {
	const target = H.fromLabel(targetLabel)
	const german = S.newPiece(state, germanAsset, target.q - 1, target.r)
	const soviet = S.newPiece(state, sovietAsset, target.q, target.r)
	state.pieces.push(german, soviet)
	const battle = battleOf(state, target, [german])
	return { german, soviet, battle }
}

test("CRT 表结构", () => {
	assert.equal(C.CRT.length, 6)
	for (const row of C.CRT) assert.equal(row.length, 9)
	assert.equal(C.HEADERS.length, 9)
})

test("赔率列：1:1 / 2:1 / 1:2 / 1:4 / 低于 1:6", () => {
	const state = fresh()
	let pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, 3)
	assert.equal(C.roundedOdds(4, 4), "1:1")

	state.pieces = []
	pair = duel(state, "德国/ge_87(41).svg", "苏联/ru_43(19).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, 4)
	assert.equal(C.roundedOdds(8, 4), "2:1")

	state.pieces = []
	state.phase = "苏军第一次行动 · 战斗"
	pair = duel(state, "苏联/ru_43(19).svg", "德国/ge_87(41).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, 2)

	state.pieces = []
	pair = duel(state, "苏联/ru_35(10).svg", "德国/ge_87(41).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, 1)

	state.pieces = []
	pair = duel(state, "苏联/ru_12(5).svg", "德国/ge_87(41).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, -1)
	assert.equal(C.roundedOdds(1, 8), "低于 1:6")
})

test("HQ（斯图卡）加 3 列，封顶 8", () => {
	const state = fresh()
	const pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	assert.equal(C.column(state, pair.battle).column, 3)
	pair.battle.hq = 1
	assert.equal(C.column(state, pair.battle).column, 6)
	pair.battle.hq = null
	state.pieces = []
	const strong = duel(state, "德国/ge_87(41).svg", "苏联/ru_12(5).svg", "M22")
	assert.equal(C.column(state, strong.battle).column, 8)
	strong.battle.hq = 1
	assert.equal(C.column(state, strong.battle).column, 8, "HQ 封顶 8")
})

test("地形修正：大城市 ×2", () => {
	const state = fresh()
	const pair = duel(state, "德国/ge_87(41).svg", "苏联/ru_43(19).svg", "R09")
	const result = C.column(state, pair.battle)
	assert.equal(result.attack, 8)
	assert.equal(result.defense, 8)
	assert.equal(result.column, 3)
})

test("结算：骰点落在 CRT 对应列", () => {
	const state = fresh("combat-resolve")
	const pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	state.battles = [pair.battle]
	C.resolve(state, pair.battle)
	assert.ok(pair.battle.roll >= 1 && pair.battle.roll <= 6)
	assert.equal(pair.battle.result, C.CRT[pair.battle.roll - 1][3])
	assert.ok(state.log.some(line => line.includes("战斗")))
})

test("EX：双方各损失一枚，先攻后守", () => {
	const state = fresh()
	const pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	const battle = pair.battle
	battle.result = "EX"
	battle.loseAttack = true
	battle.loseDefense = true
	battle.retreat = [pair.german.id, pair.soviet.id]
	state.battles = [battle]
	assert.equal(C.lossChoices(state, battle).length, 1)
	assert.equal(C.lose(state, battle, pair.german), true)
	assert.equal(state.pieces.includes(pair.german), false)
	assert.equal(battle.loseAttack, false)
	assert.equal(C.lose(state, battle, pair.soviet), true)
	assert.equal(state.pieces.includes(pair.soviet), false)
	assert.equal(battle.done, true)
})

test("DR：守方撤退格按安全距离筛选", () => {
	const state = fresh()
	const pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	const battle = pair.battle
	battle.result = "DR"
	battle.retreat = [pair.soviet.id]
	state.battles = [battle]
	const hexes = C.retreats(state, battle, pair.soviet)
	assert.ok(hexes.length > 0, "应有可撤退格")
	for (const hex of hexes) {
		assert.equal(H.distance(hex, pair.soviet), 2, "DR 只看第 2 圈")
		assert.equal(H.distance(hex, battle.target), 2, "不得靠近威胁格")
	}
})

test("HQ（斯图卡）设置：+3 列且可取消", () => {
	const R = require("../rules.js")
	const state = fresh()
	state.active = "Axis"
	const pair = duel(state, "德国/ge_44(11).svg", "苏联/ru_43(19).svg", "M22")
	const hq = S.newPiece(state, "德国/ge_agc.svg", 11, 21)
	state.pieces.push(hq)
	state.battles = [pair.battle]
	assert.equal(C.column(state, pair.battle).column, 3)
	assert.equal(C.headquarters(state, pair.battle).length, 1)
	R.action(state, "Axis", "set_hq", { target: "M22", unit: hq.id })
	assert.equal(pair.battle.hq, hq.id)
	assert.equal(C.column(state, pair.battle).column, 6)
	R.action(state, "Axis", "set_hq", { target: "M22", unit: null })
	assert.equal(pair.battle.hq, null)
	assert.equal(C.column(state, pair.battle).column, 3)
})

if (failures) {
	console.error(failures + " combat test(s) failed")
	process.exit(1)
}
console.log("All combat tests passed")
