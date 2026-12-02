"use strict"

// 移动、铁路移动、海运、空降（Movement / RailMovement / SeaMovement 的移植）。

const H = require("./hex.js")
const D = require("./data.js")
const S = require("./state.js")

const PARTISAN = "苏军游击队/partisan.svg"

// 移动力（Movement.Allowance）
function allowance(state, piece) {
	const side = D.sideOf(piece.asset)
	const phase = state.phase || ""
	if (!phase.endsWith(" · 移动") || side !== (phase.startsWith("苏军") ? "苏方" : "德方"))
		return 0
	const name = D.family(piece.asset)
	const second = phase.includes("第二次")
	if (name === "ru_stavka" || name.startsWith("ge_ag")) {
		if (!second) return 0
		return 7
	}
	if (!side || piece.asset.startsWith("工人/")) return 0
	const base = D.movementBase(piece.asset)
	if (!base) return 0
	if (!second) {
		if (state.weather === "降雪") return Math.floor((base + 1) / 2)
		if (state.weather === "泥泞") return Math.min(2, base)
		if (state.weather === "轻泥泞") return Math.min(4, base)
		return base
	}
	if (!D.isMobileSecondAction(piece.asset)) return 0
	if (state.weather === "泥泞") return 0
	if (state.weather === "降雪") return 1
	const german = piece.asset.startsWith("德国/")
	return Math.min(base, german && state.weather !== "轻泥泞" ? 4 : 2)
}

function kerch(a, b) {
	if (a.q === 36 && b.q === 36 && Math.min(a.r, b.r) === 18)
		return Math.max(a.r, b.r) === 19
	return false
}

// 敌方控制区（ZOC）
function enemyZones(state, side) {
	const zones = new Set()
	for (const piece of state.pieces) {
		const other = D.sideOf(piece.asset)
		if (!other || other === side) continue
		const hex = { q: piece.q, r: piece.r }
		for (const next of H.neighbors(hex)) {
			const label = H.label(next.q, next.r)
			if (!D.isWater(label) && !D.isEdgeClosed(hex, next) && !kerch(hex, next))
				zones.add(H.key(next.q, next.r))
		}
	}
	return zones
}

function endsMove(state, unit, from, to, zones) {
	const text = D.terrainText(to)
	const name = D.family(unit.asset)
	if (!zones.has(H.key(to.q, to.r)) && !kerch(from, to)
		&& (!text.includes("森林") || D.isInfantryUnit(unit.asset))
		&& (!text.includes("山地") || D.isMountainUnit(unit.asset))) {
		if (text.includes("沼泽")) return state.weather !== "降雪"
		return false
	}
	return true
}

function fitsStack(state, asset, hex) {
	const weight = D.stackWeight(asset)
	if (weight === 0) return true
	const total = S.piecesAt(state, hex).reduce((sum, piece) => sum + D.stackWeight(piece.asset), 0)
	return total + weight <= 6
}

function hostileOccupants(state, hex, side) {
	return S.piecesAt(state, hex).filter(piece => {
		const other = D.sideOf(piece.asset)
		return (other && other !== side) || (side === "德方" && piece.asset === PARTISAN)
	})
}

// 常规移动可达格（Movement.Routes）：返回 label → path
function routes(state, piece) {
	const result = {}
	const remaining = allowance(state, piece) - piece.movementSpent
	if (remaining <= 0 || piece.movementEnded) return result
	const side = D.sideOf(piece.asset)
	if (!side) return result
	const zones = enemyZones(state, side)
	const start = { q: piece.q, r: piece.r }
	if (zones.has(H.key(start.q, start.r)) && (state.phase.includes("第二次") || piece.movementSpent > 0))
		return result
	const visited = new Map()
	visited.set(H.key(start.q, start.r), [])
	const queue = [start]
	while (queue.length) {
		const current = queue.shift()
		const path = visited.get(H.key(current.q, current.r))
		for (const next of H.neighbors(current)) {
			if (next.q === start.q && next.r === start.r) continue
			const nextLabel = H.label(next.q, next.r)
			if (D.isWater(nextLabel)) continue
			if (D.isEdgeClosed(current, next) && !kerch(current, next)) continue
			if (zones.has(H.key(next.q, next.r)) && (zones.has(H.key(current.q, current.r)) || kerch(current, next))) continue
			if (hostileOccupants(state, next, side).length) continue
			const nextPath = [...path, next]
			const nextKey = H.key(next.q, next.r)
			if (!(nextLabel in result) && fitsStack(state, piece.asset, next))
				result[nextLabel] = nextPath
			if (nextPath.length < remaining && !visited.has(nextKey) && !endsMove(state, piece, current, next, zones)) {
				visited.set(nextKey, nextPath)
				queue.push(next)
			}
		}
	}
	return result
}

// ---------------------------------------------------------------- 铁路移动

function railLimit(state, soviet) {
	if (!soviet) return state.weather === "降雪" ? 3 : 6
	return 5
}

function railRemaining(state, soviet) {
	return Math.max(0, railLimit(state, soviet) - (soviet ? state.sovietRailUsed : state.axisRailUsed))
}

function railRoutes(state, piece) {
	const result = {}
	const side = D.sideOf(piece.asset)
	if (!side) return result
	const soviet = side === "苏方"
	const phase = (soviet ? "苏军" : "德军") + "第一次行动 · 移动"
	if (state.phase !== phase) return result
	if (allowance(state, piece) <= 0 || piece.movementEnded || piece.movementSpent > 0) return result
	if (piece.freeRailRound !== state.round && railRemaining(state, soviet) === 0) return result
	const startLabel = H.label(piece.q, piece.r)
	if (!D.hasRail(startLabel)) return result

	const blocked = new Set(enemyZones(state, side))
	for (const other of state.pieces) {
		const otherSide = D.sideOf(other.asset)
		if ((otherSide && otherSide !== side) || other.asset === PARTISAN)
			blocked.add(H.label(other.q, other.r))
	}
	for (const [label, owner] of Object.entries(state.railOwners)) {
		if (owner !== side) blocked.add(label)
	}
	for (const [label, round] of Object.entries(state.axisRailCapturedRound)) {
		if (round === state.round) blocked.add(label)
	}
	if (blocked.has(startLabel)) return result

	// 出口判定：芬兰德军到 B14；德军 R==0；苏军 R==30+(Q&1)
	const finlandStart = !soviet && D.FINLAND.has(startLabel)
	const startHex = { q: piece.q, r: piece.r }
	const visited = new Map()
	visited.set(startLabel, null)
	const queue = [startLabel]
	let hasExit = false
	while (queue.length) {
		const label = queue.shift()
		const hex = H.fromLabel(label)
		if (!hex) continue
		if (finlandStart ? label === "B14" : (soviet ? hex.r === 30 + (hex.q & 1) : hex.r === 0))
			hasExit = true
		for (const next of D.railNeighbors(label)) {
			if (blocked.has(next) || visited.has(next)) continue
			visited.set(next, label)
			queue.push(next)
		}
	}
	if (!hasExit) return result

	for (const label of visited.keys()) {
		if (label === startLabel) continue
		const hex = H.fromLabel(label)
		if (!hex) continue
		if (!fitsStack(state, piece.asset, hex)) continue
		const path = []
		let cursor = label
		while (cursor !== startLabel) {
			path.unshift(H.fromLabel(cursor))
			cursor = visited.get(cursor)
		}
		result[label] = path
	}
	return result
}

function railMove(state, piece, path) {
	const side = D.sideOf(piece.asset)
	const soviet = side === "苏方"
	if (piece.freeRailRound !== state.round) {
		if (soviet) state.sovietRailUsed++
		else state.axisRailUsed++
	}
	for (const hex of path) {
		piece.q = hex.q
		piece.r = hex.r
		require("./phase.js").capture(state, piece)
	}
	piece.movementEnded = true
	piece.movementSpent = Math.max(piece.movementSpent, 1)
}

// ---------------------------------------------------------------- 海运

function seaTargets(state, piece, invasion) {
	const result = new Map()
	const side = D.sideOf(piece.asset)
	if (!side) return result
	const soviet = side === "苏方"
	const startLabel = H.label(piece.q, piece.r)
	const inBaltic = D.BALTIC.has(startLabel)
	const isPort = D.PORTS.has(startLabel)
	const phase = (soviet ? "苏军" : "德军") + "第一次行动 · 移动"
	if (state.phase !== phase || piece.movementEnded || piece.movementSpent > 0 || allowance(state, piece) <= 0)
		return result

	let chance
	if (inBaltic) {
		if (soviet || invasion || (isPort ? state.balticPortUsed : state.balticCoastUsed))
			return result
		chance = isPort ? 4 : 3
	} else {
		if (!D.BLACK.has(startLabel) || (soviet ? state.sovietBlackSeaUsed : state.axisBlackSeaUsed))
			return result
		if (invasion && (!isPort || state.cityOwners[startLabel] !== side
			|| (soviet ? state.sovietLandingsUsed : state.axisLandingsUsed) >= 2))
			return result
		chance = 3 + D.BLACK_PORTS.filter(label => state.cityOwners[label] === side).length
	}

	const zones = enemyZones(state, side)
	for (const label of (inBaltic ? D.BALTIC : D.BLACK)) {
		if (label === startLabel) continue
		if (!invasion && !D.PORTS.has(label)) continue
		const hex = H.fromLabel(label)
		if (!hex || D.isWater(label)) continue
		if (zones.has(H.key(piece.q, piece.r)) && zones.has(H.key(hex.q, hex.r))) continue
		if (!fitsStack(state, piece.asset, hex)) continue
		if (hostileOccupants(state, hex, side).length) continue
		result.set(label, chance)
	}
	return result
}

function seaResolve(state, piece, targetLabel, invasion, roll) {
	const targets = seaTargets(state, piece, invasion)
	if (!targets.has(targetLabel)) return false
	const side = D.sideOf(piece.asset)
	const soviet = side === "苏方"
	const startLabel = H.label(piece.q, piece.r)
	if (D.BALTIC.has(startLabel)) {
		if (D.PORTS.has(startLabel)) state.balticPortUsed = true
		else state.balticCoastUsed = true
	} else if (soviet) {
		state.sovietBlackSeaUsed = true
	} else {
		state.axisBlackSeaUsed = true
	}
	if (invasion) {
		if (soviet) state.sovietLandingsUsed++
		else state.axisLandingsUsed++
	}
	const target = H.fromLabel(targetLabel)
	if (roll <= targets.get(targetLabel)) {
		piece.q = target.q
		piece.r = target.r
		piece.movementSpent = allowance(state, piece)
		piece.movementEnded = true
		if (invasion) piece.isolationExemptThrough = state.round + 1
		require("./phase.js").capture(state, piece)
		S.log(state, "> " + D.unitName(piece.asset) + " 海运至 " + targetLabel + "（骰点 " + roll + "/6）")
	} else {
		state.pieces.splice(state.pieces.indexOf(piece), 1)
		state.casualties.push(piece.asset)
		S.log(state, "!" + D.unitName(piece.asset) + " 海运失败（骰点 " + roll + "/6），被消灭")
	}
	return true
}

// ---------------------------------------------------------------- 空降

function dropPhase(state) {
	return state.phase === "苏军第一次行动 · 空降（仅雪天）" && state.weather === "降雪"
}

function dropCells(state, asset) {
	const stavka = state.pieces.find(piece => piece.asset === "苏联/ru_stavka.svg")
	if (!dropPhase(state) || !stavka) return []
	const zones = enemyZones(state, "苏方")
	const result = []
	for (const tile of D.TILES) {
		if (D.isWater(tile.label)) continue
		const hex = { q: tile.q, r: tile.r }
		if (H.distance(stavka, hex) > 8) continue
		if (zones.has(H.key(hex.q, hex.r))) continue
		const text = tile.terrain
		if (text.includes("森林") || text.includes("山地")) continue
		if (!fitsStack(state, asset, hex)) continue
		result.push(tile.label)
	}
	return result
}

// ---------------------------------------------------------------- 部署放置

function canPlace(state, asset, hex) {
	if (D.unitName(asset).startsWith("partisan")) {
		const label = H.label(hex.q, hex.r)
		if (!D.SOVIET_TERRITORY.has(label)) return false
		if (S.piecesAt(state, hex).some(piece => D.sideOf(piece.asset) === "德方")) return false
		if (S.piecesAt(state, hex).some(piece => piece.asset === PARTISAN)) return false
		return true
	}
	const side = D.sideOf(asset)
	if (!side) return false
	if (state.surrendered.some(key => key.startsWith(asset.split("/")[0] + "/"))) return false
	if (S.piecesAt(state, hex).some(piece => piece.asset === PARTISAN) && side === "德方") return false
	if (hostileOccupants(state, hex, side).length) return false
	if (state.guidedSetup && !fitsStack(state, asset, hex)) return false
	return true
}

module.exports = {
	PARTISAN,
	allowance,
	kerch,
	enemyZones,
	endsMove,
	fitsStack,
	hostileOccupants,
	routes,
	railLimit,
	railRemaining,
	railRoutes,
	railMove,
	seaTargets,
	seaResolve,
	dropPhase,
	dropCells,
	canPlace,
}
