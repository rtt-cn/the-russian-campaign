"use strict"

// node tests/setup.test.js

const assert = require("node:assert/strict")
const R = require("../rules.js")
const D = require("../data.js")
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

test("初始布置：91 棋子 + 38 城市 + 373 铁路格", () => {
	const state = R.setup("setup-test")
	assert.equal(state.pieces.length + state.pendingDeployment.length, 91)
	assert.equal(Object.keys(state.cityOwners).length, 38)
	assert.ok(Object.keys(state.railOwners).length >= 370)
	assert.equal(state.phase, "布置")
	assert.equal(state.guidedSetup, true)
	assert.equal(state.active, "Soviet", "苏军先部署")
})

test("地图数据：1354 格 / 394 铁路边 / 1 水域阻断边", () => {
	assert.equal(D.TILES.length, 1354)
	let rail = 0
	for (const list of D.RAIL.values()) rail += list.length
	assert.equal(rail / 2, 394)
	assert.equal(D.CLOSED.size, 1)
	assert.equal(D.isWater("A01"), true)
	assert.equal(D.isCity("R09"), true)
	assert.equal(D.cityName("R09"), "莫斯科")
})

test("部署区：9 个，集结格上的棋子进入待部署", () => {
	const state = R.setup("setup-test")
	assert.equal(D.ZONES.length, 9)
	assert.ok(state.pendingDeployment.length > 0)
	const first = state.pendingDeployment[0]
	assert.ok(first.zone === "波罗的海军区" || first.zone === "西方军区")
	assert.ok(first.allowed.length > 0)
})

test("增援序列：全部可解析且棋子存在", () => {
	const rows = [...R.static_view().arrivals]
	assert.ok(rows.length > 60)
	let count = 0
	for (const entry of rows) {
		for (const row of entry.rows) {
			count++
			assert.ok(D.COUNTERS.includes(row.asset), row.asset)
			if (row.city) assert.ok(D.TILE_BY_LABEL.has(row.city), row.city)
		}
	}
	assert.ok(count >= 88, "增援条目 " + count)
})

test("棋子派生：战斗力 / 移动力 / 堆叠重量", () => {
	assert.equal(D.combatFactor("德国/ge_108(1ss).svg"), 10)
	assert.equal(D.combatFactor("苏联/ru_35(10).svg"), 3)
	assert.equal(D.combatFactor("工人/wk_moscow.svg"), 3)
	assert.equal(D.combatFactor("德国/ge_agn.svg"), 1)
	assert.equal(D.movementBase("德国/ge_34(10).svg"), 4)
	assert.equal(D.movementBase("苏联/ru_35(10).svg"), 5)
	assert.equal(D.stackWeight("苏联/ru_35(10).svg"), 2)
	assert.equal(D.stackWeight("苏联/ru_43(19).svg"), 3)
	assert.equal(D.stackWeight("德国/ge_87(41).svg"), 2)
	assert.equal(D.stackWeight("工人/wk_moscow.svg"), 0)
	assert.equal(D.sideOf("德国/ge_34(10).svg"), "德方")
	assert.equal(D.sideOf("苏联/ru_43(19).svg"), "苏方")
	assert.equal(D.sideOf("注记/combat.svg"), "")
})

test("苏联领土与铁路初始归属", () => {
	assert.equal(D.SOVIET_TERRITORY.has("R09"), true, "莫斯科是苏联领土")
	assert.equal(D.SOVIET_TERRITORY.has("A01"), false, "波罗的海是水域")
	assert.equal(D.INITIAL_RAIL_OWNER.get("R09"), "苏方")
	assert.equal(D.INITIAL_RAIL_OWNER.get("B14"), "德方")
})

if (failures) {
	console.error(failures + " setup test(s) failed")
	process.exit(1)
}
console.log("All setup tests passed")
