"use strict"

// 回合推进、天气、占领、胜负、孤立、游击队清除（TurnProgress 的移植）。

const H = require("./hex.js")
const D = require("./data.js")
const S = require("./state.js")

// PhaseStrip 的 17 个阶段（顺序即推进顺序）
const PHASES = [
	"德军第一次行动 · 补充（每年）",
	"德军第一次行动 · 增援（1）",
	"德军第一次行动 · 移动",
	"德军第一次行动 · 战斗",
	"德军第二次行动 · 增援（2）",
	"德军第二次行动 · 移动",
	"德军第二次行动 · 战斗",
	"苏军第一次行动 · 补充",
	"苏军第一次行动 · 增援（1）",
	"苏军第一次行动 · 移动",
	"苏军第一次行动 · 空降（仅雪天）",
	"苏军第一次行动 · 战斗",
	"苏军第二次行动 · 增援（2）",
	"苏军第二次行动 · 移动",
	"苏军第二次行动 · 战斗",
	"苏军第二次行动 · 部署游击队",
	"回合结束",
]

const MONTHS = ["1–2月", "3–4月", "5–6月", "7–8月", "9–10月", "11–12月"]

const WEATHER_TABLE = [
	["晴朗", "晴朗", "轻泥泞", "轻泥泞", "泥泞", "降雪"], // 3–4 月
	["晴朗", "晴朗", "晴朗", "轻泥泞", "轻泥泞", "泥泞"], // 9–10 月
	["晴朗", "轻泥泞", "泥泞", "降雪", "降雪", "降雪"], // 11–12 月
]

const PARTISAN = "苏军游击队/partisan.svg"

function currentPeriod(state) {
	if (state.period >= 1 && state.period <= 6) return state.period
	if (!Number.isInteger(state.round) || state.round < 1) return 3
	return ((state.round - 1) % 6 + 2) % 6 + 1
}

function monthLabel(state) {
	return MONTHS[currentPeriod(state) - 1]
}

function setWeather(state) {
	const period = state.period
	const row = period === 6 ? 2 : period === 5 ? 1 : period === 2 ? 0 : -1
	const roll = row >= 0 ? S.die(state) : 0
	state.weather = row >= 0 ? WEATHER_TABLE[row][roll - 1] : (period === 1 ? "降雪" : "晴朗")
	S.log(state, "> " + monthLabel(state) + "天气：" + state.weather + (roll === 0 ? "（固定）" : "（骰点 " + roll + "）"))
}

function stukasRemaining(state) {
	if (state.year < 1941 || state.year > 1943 || state.weather === "降雪") return 0
	const base = state.weather === "轻泥泞" || state.weather === "泥泞"
		? (state.year <= 1942 ? 1 : 0)
		: (1944 - state.year)
	return Math.max(0, base - state.stukasUsed)
}

function capture(state, piece) {
	if (state.winner) return
	const side = D.sideOf(piece.asset)
	if (!side) return
	const label = H.label(piece.q, piece.r)
	const mixed = S.piecesAt(state, piece).some(other => {
		const otherSide = D.sideOf(other.asset)
		return otherSide && otherSide !== side
	})
	if (mixed) return
	if (D.isObjective(label)) {
		state.cityOwners[label] = side
		checkVictory(state)
	}
	if (D.hasRail(label)) {
		const current = state.railOwners[label]
		if (current != null && current !== side) state.axisRailCapturedRound[label] = state.round
		state.railOwners[label] = side
	}
}

function checkVictory(state) {
	if (state.winner || state.guidedSetup) return
	if (state.cityOwners["R09"] === "德方") state.winner = "轴心国"
	else if (state.cityOwners["E31"] === "苏方") state.winner = "苏联"
	if (state.winner) {
		S.log(state, ".h1 " + state.winner + "占领" + (state.winner === "苏联" ? "柏林 E31" : "莫斯科 R09") + "，取得胜利。")
	}
}

function removePartisans(state) {
	const move = require("./move.js")
	const zones = move.enemyZones(state, "苏方")
	const ss = state.pieces.filter(piece => D.sideOf(piece.asset) === "德方" && D.unitName(piece.asset).includes("ss)"))
	for (const marker of state.pieces.filter(piece => piece.asset === PARTISAN)) {
		const inZoc = zones.has(H.key(marker.q, marker.r))
		const nearSS = ss.some(piece => H.distance(piece, marker) <= 5)
		if (inZoc || nearSS) {
			state.pieces.splice(state.pieces.indexOf(marker), 1)
			S.log(state, "> " + marker.q + "," + marker.r + " 游击队移除（" + (inZoc ? "敌方控制区" : "距党卫军不超过 5 格") + "）")
		}
	}
}

function resolveIsolation(state, side) {
	const move = require("./move.js")
	const blocked = new Set(move.enemyZones(state, side))
	for (const piece of state.pieces) {
		const other = D.sideOf(piece.asset)
		if (other && other !== side) blocked.add(H.key(piece.q, piece.r))
	}
	for (const [label, owner] of Object.entries(state.cityOwners)) {
		if (owner && owner !== side && D.isCity(label)) blocked.add(label)
	}

	// 己方未被封锁的城市 → 沿铁路扩张
	const supply = new Set()
	for (const [label, owner] of Object.entries(state.cityOwners)) {
		if (owner !== side || !D.isCity(label)) continue
		if (!blocked.has(label)) supply.add(label)
	}
	const queue = [...supply]
	while (queue.length) {
		const label = queue.shift()
		for (const next of D.railNeighbors(label)) {
			if (blocked.has(next) || supply.has(next)) continue
			supply.add(next)
			queue.push(next)
		}
	}

	// 从铁路网向外陆路扩张 4（降雪）或 8 格
	const radius = state.weather === "降雪" ? 4 : 8
	const reached = new Set(supply)
	let frontier = new Set(supply)
	for (let step = 0; step < radius; step++) {
		const nextFrontier = new Set()
		for (const label of frontier) {
			const hex = H.fromLabel(label)
			if (!hex) continue
			for (const next of H.neighbors(hex)) {
				const nextLabel = H.label(next.q, next.r)
				if (D.isWater(nextLabel) || D.isEdgeClosed(label, nextLabel) || reached.has(nextLabel) || blocked.has(nextLabel)) continue
				reached.add(nextLabel)
				nextFrontier.add(nextLabel)
			}
		}
		frontier = nextFrontier
	}

	for (const piece of [...state.pieces]) {
		if (D.unitName(piece.asset).startsWith("ru_12(")) continue
		if (piece.isolationExemptThrough >= state.round) continue
		const label = H.label(piece.q, piece.r)
		if (reached.has(label)) continue
		if (D.isCity(label) && state.cityOwners[label] === side) continue
		state.pieces.splice(state.pieces.indexOf(piece), 1)
		state.casualties.push(piece.asset)
		S.log(state, "! " + label + " " + side + " " + D.unitName(piece.asset) + " 因孤立被消灭（在 " + radius + " 格内无畅通补给路径）")
	}
}

function phaseHeader(state) {
	const phase = state.phase
	if (phase === PHASES[0]) {
		S.log(state, ".h1 第 " + state.round + " 回合 · " + state.year + " 年 " + monthLabel(state))
		S.log(state, "#ax 德军第一次行动")
	} else if (phase === "德军第二次行动 · 增援（2）") {
		S.log(state, "#ax 德军第二次行动")
	} else if (phase === "苏军第一次行动 · 补充") {
		S.log(state, "#sv 苏军第一次行动")
	} else if (phase === "苏军第二次行动 · 增援（2）") {
		S.log(state, "#sv 苏军第二次行动")
	} else if (phase === "回合结束") {
		S.log(state, ".h2 回合结束")
	} else {
		S.log(state, ".h3 " + phase)
	}
}

function advance(state) {
	checkVictory(state)
	if (state.winner) return
	const index = PHASES.indexOf(state.phase)
	const first = state.period === 0 || index < 0
	if (state.period === 0) {
		for (const piece of state.pieces) {
			if (state.cityOwners[H.label(piece.q, piece.r)] == null) capture(state, piece)
		}
	}
	state.period = currentPeriod(state)
	state.lastWeather = state.weather
	state.lastPeriod = state.period

	if (index === PHASES.length - 1) {
		require("./reinforce.js").checkSurrenders(state)
		state.round++
		state.sovietBlackSeaUsed = false
		state.axisBlackSeaUsed = false
		state.balticCoastUsed = false
		state.balticPortUsed = false
		state.stukasUsed = 0
		state.sovietRailUsed = 0
		state.axisRailUsed = 0
		state.axisRailCapturedRound = {}
		state.usedHQ = []
		if (state.period === 6) {
			state.period = 1
			state.year++
		} else {
			state.period++
		}
		state.phase = PHASES[0]
		phaseHeader(state)
		setWeather(state)
	} else {
		switch (state.phase) {
		case "德军第一次行动 · 战斗":
			removePartisans(state)
			break
		case "德军第二次行动 · 战斗":
			resolveIsolation(state, "德方")
			break
		case "苏军第二次行动 · 战斗":
			resolveIsolation(state, "苏方")
			break
		}
		let next = index + 1
		if (PHASES[next].includes("空降") && state.weather !== "降雪") next++
		state.phase = PHASES[next]
		phaseHeader(state)
		if (first) setWeather(state)
	}
}

module.exports = {
	PHASES,
	MONTHS,
	WEATHER_TABLE,
	PARTISAN,
	currentPeriod,
	monthLabel,
	setWeather,
	stukasRemaining,
	capture,
	checkVictory,
	removePartisans,
	resolveIsolation,
	advance,
}
