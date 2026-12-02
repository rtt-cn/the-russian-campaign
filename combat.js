"use strict"

// 战斗：赔率 CRT、修正、结算、撤退、损失、战斗计划校验（Combat 的移植）。

const H = require("./hex.js")
const D = require("./data.js")
const S = require("./state.js")

const HEADERS = ["1:5/1:6", "1:3/1:4", "1:2", "1:1", "2:1", "3:1", "4:1", "5:1/6:1", "7:1/9:1"]

// CRT[骰点-1][列]
const CRT = [
	["AE", "AE", "AE", "A1", "A1", "AR", "C", "EX", "DR"],
	["AE", "AE", "A1", "A1", "AR", "C", "EX", "DR", "D1"],
	["AE", "A1", "AR", "AR", "C", "EX", "DR", "D1", "DE"],
	["A1", "AR", "AR", "C", "EX", "DR", "D1", "DE", "DE"],
	["AR", "AR", "C", "EX", "DR", "D1", "DE", "DE", "DS"],
	["AR", "C", "EX", "DR", "D1", "DE", "DS", "DS", "DS"],
]

function hexOf(hex) {
	return { q: hex.q, r: hex.r }
}

function sameHex(a, b) {
	return a && b && a.q === b.q && a.r === b.r
}

function sideOfPhase(state) {
	return (state.phase || "").startsWith("德军") ? "德方" : "苏方"
}

function friendly(state, piece, side) {
	return D.sideOf(piece.asset) === side
}

function enemy(state, piece, side) {
	const other = D.sideOf(piece.asset)
	return other !== "" && other !== side
}

function attackersOf(state, battle) {
	return state.pieces.filter(piece => battle.attackers.includes(piece.id))
}

function defendersOf(state, battle) {
	const result = []
	for (const target of targetsOf(battle)) {
		for (const piece of S.piecesAt(state, target)) {
			if (enemy(state, piece, sideOfPhase(state))) result.push(piece)
		}
	}
	return result
}

function targetsOf(battle) {
	return [battle.target, ...(battle.otherTargets || [])]
}

function assignedTo(battle, target) {
	const key = H.key(target.q, target.r)
	return battle.attacksAt && battle.attacksAt[key] ? battle.attacksAt[key] : battle.attackers
}

// 相邻的可攻击友军
function adjacentAttackers(state, hex) {
	const side = sideOfPhase(state)
	return state.pieces.filter(piece =>
		friendly(state, piece, side)
		&& H.adjacent(piece, hex)
		&& !D.isEdgeClosed({ q: piece.q, r: piece.r }, hex)
		&& !require("./move.js").kerch({ q: piece.q, r: piece.r }, hex))
}

function enemyHexes(state, piece) {
	const side = sideOfPhase(state)
	const result = []
	for (const next of H.neighbors(piece)) {
		const label = H.label(next.q, next.r)
		if (D.isEdgeClosed(piece, next) || require("./move.js").kerch(piece, next)) continue
		if (S.piecesAt(state, next).some(other => enemy(state, other, side))) result.push(next)
	}
	return result
}

function extraTargets(state, unit, count) {
	const elsewhere = new Set(state.pieces
		.filter(piece => friendly(state, piece, sideOfPhase(state)) && !sameHex(piece, unit))
		.map(piece => piece.id))
	const free = enemyHexes(state, unit).filter(hex =>
		!state.battles.some(battle => sameHex(battle.target, hex) && battle.attackers.some(id => elsewhere.has(id))))
	return Math.max(0, free.length - count)
}

// 战斗计划校验（Combat.PlanProblem）：返回 {hex, why} 或 null
function planProblem(state) {
	const side = sideOfPhase(state)
	const enemyPositions = [...new Map(state.pieces
		.filter(piece => enemy(state, piece, side))
		.map(piece => [H.key(piece.q, piece.r), { q: piece.q, r: piece.r }])).values()]
	for (const hex of enemyPositions) {
		const adjacent = adjacentAttackers(state, hex)
		if (!adjacent.length) continue
		if (!state.battles.some(battle => targetsOf(battle).some(target => sameHex(target, hex)) && attackersOf(state, battle).length))
			return { hex, why: H.label(hex.q, hex.r) + " 的守军尚未被攻击。" }
		const missing = adjacent.find(piece => !state.battles.some(battle => battle.attackers.includes(piece.id)))
		if (missing)
			return { hex: { q: missing.q, r: missing.r }, why: H.label(missing.q, missing.r) + " 的 " + D.unitName(missing.asset) + " 尚未分配攻势。" }
	}

	const groups = new Map()
	for (const piece of state.pieces) {
		if (!friendly(state, piece, side)) continue
		const key = H.key(piece.q, piece.r)
		if (!groups.has(key)) groups.set(key, [])
		groups.get(key).push(piece)
	}
	for (const [key, group] of groups) {
		const lists = group.map(piece => state.battles.filter(battle => battle.attackers.includes(piece.id)))
		const extra = lists.reduce((sum, list) => sum + Math.max(0, list.length - 1), 0)
		const split = lists.some(list => list.length > 1 && list.some(battle => battle.attackers.length > 1))
		if ((extra > 0 && extra > extraTargets(state, group[0], group.length)) || split) {
			const hex = { q: group[0].q, r: group[0].r }
			return { hex, why: H.label(hex.q, hex.r) + " 的多格攻击可拆分，请分别指定目标。" }
		}
	}
	return null
}

function linkedBattles(state, start) {
	const list = [start]
	for (let i = 0; i < list.length; i++) {
		for (const battle of state.battles) {
			if (list.includes(battle)) continue
			if (list[i].attackers.some(id => battle.attackers.includes(id))) list.push(battle)
		}
	}
	return list
}

function combinedBattle(state, group) {
	if (group.length === 1) return group[0]
	const targets = []
	for (const battle of group) {
		for (const target of targetsOf(battle)) {
			if (!targets.some(other => sameHex(other, target))) targets.push(target)
		}
	}
	const battle = {
		target: targets[0],
		otherTargets: targets.slice(1),
		attacksAt: {},
		attackers: [],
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
	for (const target of targets) {
		const key = H.key(target.q, target.r)
		const source = group.find(battle2 => targetsOf(battle2).some(other => sameHex(other, target)))
		battle.attacksAt[key] = assignedTo(source, target).slice()
	}
	for (const item of group) {
		for (const id of item.attackers) if (!battle.attackers.includes(id)) battle.attackers.push(id)
		if (item.hq != null && battle.hq == null) battle.hq = item.hq
	}
	return battle
}

// Combat.Headquarters：可用 HQ（斯图卡）列表
function headquarters(state, battle) {
	const separate = state.battles.filter(other =>
		other !== battle && !other.attackers.some(id => battle.attackers.includes(id)) && other.result == null)
	if (state.phase !== "德军第一次行动 · 战斗") return []
	if (require("./phase.js").stukasRemaining(state) <= separate.filter(other => other.hq != null).length) return []
	return state.pieces.filter(piece =>
		piece.asset.startsWith("德国/ge_ag")
		&& targetsOf(battle).every(target => H.distance(piece, target) <= 8)
		&& !state.usedHQ.includes(piece.id)
		&& !separate.some(other => other.hq === piece.id))
}

// Combat.AttackFactor
function attackFactor(state, piece) {
	const base = D.combatFactor(piece.asset)
	if (D.sideOf(piece.asset) !== "德方") return base
	if (piece.asset.startsWith("芬兰/")) return base
	if (state.weather !== "降雪") return base
	if (state.year !== 1941 && state.year !== 1942) return base
	const label = H.label(piece.q, piece.r)
	if (!D.SOVIET_TERRITORY.has(label)) return base
	const range = state.year === 1941 ? 1 : 2
	const zones = require("./move.js").enemyZones(state, "德方")
	const supplied = Object.entries(state.cityOwners).some(([hex, owner]) => {
		if (owner !== "德方" || !D.isCity(hex)) return false
		const target = H.fromLabel(hex)
		if (!target || H.distance(piece, target) > range) return false
		return !zones.has(H.key(target.q, target.r)) || S.piecesAt(state, target).some(other => D.sideOf(other.asset) === "德方")
	})
	if (supplied) return base
	if (state.year !== 1941) return base / 2
	return Math.ceil(base / 2)
}

// Combat.DefenseBonus（照抄电子版：河流条件检查的是攻击者位置）
function defenseBonus(state, battle, target) {
	const text = D.terrainText(target || battle.target)
	if (text.includes("大城市")) return "大城市 ×2"
	if (text.includes("山地")) return "山地 ×2"
	const ids = assignedTo(battle, target || battle.target)
	const source = state.pieces.filter(piece => ids.includes(piece.id))
	if (text.includes("河流") && source.length && source.every(piece => D.terrainText(piece).includes("河流"))
		&& !(state.round === 1 && state.phase === "德军第一次行动 · 战斗"))
		return "河流 ×2"
	return ""
}

function roundedOdds(attack, defense) {
	if (attack <= 0 || defense <= 0) return "—"
	if (attack * 6 < defense) return "低于 1:6"
	if (attack < defense) return "1:" + Math.ceil(defense / attack)
	return Math.min(7, Math.floor(attack / defense)) + ":1"
}

// Combat.Column：返回 { column, attack, defense }
function column(state, battle) {
	const attackers = attackersOf(state, battle)
	const defenders = defendersOf(state, battle)
	const attack = attackers.reduce((sum, piece) => sum + attackFactor(state, piece), 0)
	const defense = defenders.reduce((sum, piece) =>
		sum + attackFactor(state, piece) * (defenseBonus(state, battle, piece) === "" ? 1 : 2), 0)
	if (attack <= 0 || attack * 6 < defense) return { column: -1, attack, defense }
	const ratio = attack >= defense
		? Math.floor(attack / Math.max(1, defense))
		: -Math.ceil(defense / attack)
	let index
	if (ratio <= -5) index = 0
	else if (ratio <= -3) index = 1
	else if (ratio === -2) index = 2
	else if (ratio <= 1) index = 3
	else if (ratio === 2) index = 4
	else if (ratio === 3) index = 5
	else if (ratio === 4) index = 6
	else if (ratio <= 6) index = 7
	else index = 8
	return { column: Math.min(8, index + (battle.hq != null ? 3 : 0)), attack, defense }
}

function kill(state, piece, surrender) {
	const index = state.pieces.indexOf(piece)
	if (index >= 0) state.pieces.splice(index, 1)
	;(surrender ? state.surrendered : state.casualties).push(piece.asset)
	S.log(state, (surrender ? "! " : "> ") + H.label(piece.q, piece.r) + " " + D.unitName(piece.asset) + (surrender ? " 投降，永久移除。" : " 被消灭。"))
}

// Combat.Resolve：掷骰并应用 CRT 结果；损失/撤退留给 lose/retreats 交互
function resolve(state, battle) {
	if (battle.result != null || battle.done) return false
	if (battle.hq != null && !headquarters(state, battle).some(piece => piece.id === battle.hq))
		battle.hq = null
	const result = column(state, battle)
	battle.resolvedColumn = result.column
	const attackers = attackersOf(state, battle)
	const defenders = defendersOf(state, battle)
	if (!attackers.length || !defenders.length) {
		battle.done = true
		return true
	}
	battle.attackOrigins = [...new Map(attackers.map(piece => [H.key(piece.q, piece.r), { q: piece.q, r: piece.r }])).values()]
	if (result.column < 0) {
		battle.result = "AS"
	} else {
		battle.roll = S.die(state)
		battle.result = CRT[battle.roll - 1][result.column]
		if (battle.hq != null) {
			state.stukasUsed++
			state.usedHQ.push(battle.hq)
		}
	}
	S.log(state, "> " + targetsOf(battle).map(target => H.label(target.q, target.r)).join("、")
		+ " 战斗 " + result.attack + ":" + result.defense
		+ (result.column < 0 ? "　不足 1:6" : "　" + HEADERS[result.column] + " 列，骰点 " + battle.roll)
		+ "　" + battle.result)

	if (battle.result === "AS" || battle.result === "AE")
		for (const piece of attackers) kill(state, piece, battle.result === "AS")
	if (battle.result === "DS" || battle.result === "DE")
		for (const piece of defenders) kill(state, piece, battle.result === "DS")
	battle.loseAttack = battle.result === "EX" || battle.result === "A1"
	battle.loseDefense = battle.result === "EX" || battle.result === "D1"
	if (battle.result === "A1" || battle.result === "AR" || battle.result === "EX")
		for (const piece of attackers) battle.retreat.push(piece.id)
	if (battle.result === "DR" || battle.result === "D1" || battle.result === "EX")
		for (const piece of defenders)
			if (!D.terrainText(piece).includes("森林")) battle.retreat.push(piece.id)
	continueBattle(state, battle)
	return true
}

function lossChoices(state, battle) {
	return battle.loseAttack ? attackersOf(state, battle) : defendersOf(state, battle)
}

function lose(state, battle, piece) {
	if (!(battle.loseAttack || battle.loseDefense)) return false
	if (!lossChoices(state, battle).some(other => other.id === piece.id)) return false
	kill(state, piece, false)
	battle.retreat = battle.retreat.filter(id => id !== piece.id)
	if (battle.loseAttack) battle.loseAttack = false
	else battle.loseDefense = false
	continueBattle(state, battle)
	return true
}

// Combat.Retreats：可退格
function retreats(state, battle, piece) {
	const result = []
	if (piece.asset.startsWith("工人/")) return result
	const side = D.sideOf(piece.asset)
	const zones = require("./move.js").enemyZones(state, side)
	const friendlyPiece = D.sideOf(piece.asset) === sideOfPhase(state)
	let threats = friendlyPiece ? targetsOf(battle) : battle.attackOrigins
	if (!threats.length) threats = attackersOf(state, battle).map(other => ({ q: other.q, r: other.r }))
	const separation = hex => threats.length ? Math.min(...threats.map(origin => H.distance(origin, hex))) : 0
	let frontier = [{ q: piece.q, r: piece.r }]
	for (let radius = 1; radius <= 2; radius++) {
		const next = []
		for (const current of frontier) {
			for (const candidate of H.neighbors(current)) {
				if (H.distance(piece, candidate) !== radius) continue
				if (separation(candidate) < separation(current)) continue
				if (threats.some(threat => sameHex(threat, candidate))) continue
				if (zones.has(H.key(candidate.q, candidate.r))) continue
				if (D.isWater(candidate)) continue
				if (D.isEdgeClosed(current, candidate) || require("./move.js").kerch(current, candidate)) continue
				const occupants = S.piecesAt(state, candidate)
				if (!require("./move.js").fitsStack(state, piece.asset, candidate)) continue
				if (occupants.some(other => {
					const otherSide = D.sideOf(other.asset)
					return (otherSide && otherSide !== side) || (side === "德方" && other.asset === "苏军游击队/partisan.svg")
				})) continue
				next.push(candidate)
			}
		}
		if (next.length && (radius === 2 || battle.result !== "DR")) {
			const safest = Math.max(...next.map(separation))
			for (const hex of next) if (separation(hex) === safest) result.push(hex)
		}
		frontier = next
	}
	return result
}

function continueBattle(state, battle) {
	if (battle.loseAttack || battle.loseDefense) return
	const retreating = state.pieces.filter(piece => battle.retreat.includes(piece.id))
	if (!retreating.some(piece => retreats(state, battle, piece).length > 0)) {
		for (const piece of retreating) kill(state, piece, false)
		battle.retreat = []
		battle.done = true
	}
}

// 执行一次撤退
function retreatTo(state, battle, piece, hex) {
	if (!battle.retreat.includes(piece.id)) return false
	if (!retreats(state, battle, piece).some(other => sameHex(other, hex))) return false
	piece.q = hex.q
	piece.r = hex.r
	require("./phase.js").capture(state, piece)
	battle.retreat = battle.retreat.filter(id => id !== piece.id)
	S.log(state, "> " + D.unitName(piece.asset) + " 撤退至 " + H.label(hex.q, hex.r))
	continueBattle(state, battle)
	return true
}

// 结算阶段的战斗计划：合并链并逐场结算
function mergePlan(state) {
	const list = state.battles.filter(battle => battle.attackers.length > 0)
	const merged = []
	while (list.length) {
		const group = linkedBattles(state, list[0])
		merged.push(combinedBattle(state, group))
		for (const battle of group) {
			const index = list.indexOf(battle)
			if (index >= 0) list.splice(index, 1)
		}
	}
	state.battles = merged
}

module.exports = {
	HEADERS,
	CRT,
	hexOf,
	sameHex,
	sideOfPhase,
	targetsOf,
	assignedTo,
	attackersOf,
	defendersOf,
	adjacentAttackers,
	extraTargets,
	planProblem,
	linkedBattles,
	combinedBattle,
	headquarters,
	attackFactor,
	defenseBonus,
	roundedOdds,
	column,
	resolve,
	lossChoices,
	lose,
	retreats,
	retreatTo,
	continueBattle,
	mergePlan,
}
