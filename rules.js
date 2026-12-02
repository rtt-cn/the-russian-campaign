"use strict"

// RTT 模块协议层：setup / static_view / view / action / query / finish / dont_snap。
// 规则全部在 lib/，这里只做校验、决策挂起与视图组装。
// 注意：本文件及其 require 链不使用 fs/path，保证 ?mode=replay 整局重放可用。

const H = require("./hex.js")
const D = require("./data.js")
const S = require("./state.js")
const P = require("./phase.js")
const C = require("./combat.js")
const M = require("./move.js")
const R = require("./reinforce.js")

const SCENARIO = "1941"
const SOVIET_ZONES = new Set(["波罗的海军区", "西方军区", "基辅军区", "敖德萨军区"])

exports.scenarios = [SCENARIO]
exports.default_scenario = SCENARIO
exports.roles = ["Axis", "Soviet"]

// ---------------------------------------------------------------- 行动方

function zoneSide(zone) {
	return SOVIET_ZONES.has(zone) ? "Soviet" : "Axis"
}

function actingSide(state) {
	if (state.winner) return "None"
	if (state.pending) return state.pending.side
	if (state.phase === "布置") {
		const item = state.pendingDeployment[0]
		return item ? zoneSide(item.zone) : "Axis"
	}
	if (state.phase.includes("德军")) return "Axis"
	if (state.phase.includes("苏军")) return "Soviet"
	return "Soviet"
}

function sideOfPhase(state) {
	return (state.phase || "").startsWith("德军") ? "德方" : "苏方"
}

// ---------------------------------------------------------------- setup

exports.setup = function (seed, scenario, options) {
	const state = S.newState(seed)
	S.setupFromData(state)
	state.guidedSetup = true
	state.phase = "布置"
	state.weather = "待设定"

	// OpeningSetup.Unpack：把集结格上的棋子移入待部署队列
	const usedStaging = new Set()
	for (const zone of D.ZONES) {
		for (const label of zone.staging) {
			if (usedStaging.has(label)) throw new Error("重复的开局集结格：" + zone.name)
			usedStaging.add(label)
		}
		const staging = new Set(zone.staging)
		for (const piece of [...state.pieces]) {
			if (!staging.has(H.label(piece.q, piece.r))) continue
			state.pendingDeployment.push({ asset: piece.asset, zone: zone.name, allowed: zone.allowed.slice() })
			state.pieces.splice(state.pieces.indexOf(piece), 1)
		}
	}

	state.active = actingSide(state)
	return state
}

exports.static_view = function () {
	const arrivals = []
	for (const [key, rows] of R.CALENDAR) arrivals.push({ key, rows })
	return {
		scenario: SCENARIO,
		geometry: D.GEOMETRY,
		phases: P.PHASES,
		months: P.MONTHS,
		crt: C.CRT,
		crtHeaders: C.HEADERS,
		arrivals,
		zones: D.ZONES,
	}
}

// ---------------------------------------------------------------- view

function unitView(state, piece) {
	const side = D.sideOf(piece.asset)
	const moving = state.phase.endsWith(" · 移动") && side === sideOfPhase(state)
	return {
		id: piece.id,
		asset: piece.asset,
		name: D.unitName(piece.asset),
		side,
		image: D.COUNTER_IMAGES[piece.asset] || "",
		q: piece.q,
		r: piece.r,
		label: H.label(piece.q, piece.r),
		factor: D.combatFactor(piece.asset),
		move: D.movementBase(piece.asset),
		stack: D.stackWeight(piece.asset),
		movementLeft: moving ? Math.max(0, M.allowance(state, piece) - piece.movementSpent) : 0,
		spent: piece.movementSpent,
		ended: piece.movementEnded,
	}
}

function battleView(state, battle, index) {
	const live = C.column(state, battle)
	// 结算后守方可能已消灭，列必须用结算时记录的 ResolvedColumn
	const column = battle.result != null && battle.resolvedColumn >= 0 ? battle.resolvedColumn : live.column
	return {
		index,
		target: H.label(battle.target.q, battle.target.r),
		targets: C.targetsOf(battle).map(target => H.label(target.q, target.r)),
		attackers: battle.attackers.slice(),
		attack: live.attack,
		defense: live.defense,
		odds: battle.result == null ? C.roundedOdds(live.attack, live.defense) : "",
		column,
		header: column >= 0 ? C.HEADERS[column] : "低于 1:6",
		crt: battle.result == null && column >= 0 ? C.CRT.map(row => row[column]) : [],
		hq: battle.hq,
		hqOptions: C.headquarters(state, battle).map(piece => ({
			id: piece.id,
			asset: piece.asset,
			label: H.label(piece.q, piece.r),
		})),
		result: battle.result,
		roll: battle.roll,
		done: battle.done,
		retreat: battle.retreat.slice(),
		loseAttack: battle.loseAttack,
		loseDefense: battle.loseDefense,
	}
}

function pendingView(state, player) {
	if (!state.pending) return null
	const pending = state.pending
	const battle = state.battles[pending.battleIndex]
	const base = {
		type: pending.type,
		stage: pending.stage,
		side: pending.side,
		battle: battle ? H.label(battle.target.q, battle.target.r) : "",
		options: player === pending.side ? pending.options : [],
	}
	return base
}

function stats(state) {
	return {
		railAxis: M.railRemaining(state, false),
		railAxisLimit: M.railLimit(state, false),
		railSoviet: M.railRemaining(state, true),
		railSovietLimit: M.railLimit(state, true),
		landingsAxis: Math.max(0, 2 - state.axisLandingsUsed),
		landingsSoviet: Math.max(0, 2 - state.sovietLandingsUsed),
		stukas: P.stukasRemaining(state),
		sovietReplacement: R.sovietReplacementTotal(state),
		axisCities: Object.values(state.cityOwners).filter(owner => owner === "德方").length,
		sovietCities: Object.values(state.cityOwners).filter(owner => owner === "苏方").length,
		axisCasualties: state.casualties.filter(asset => D.sideOf(asset) === "德方").length,
		sovietCasualties: state.casualties.filter(asset => D.sideOf(asset) === "苏方").length,
	}
}

exports.view = function (state, player) {
	const acting = actingSide(state)
	const view = {
		log: state.log || [],
		active: acting,
		prompt: promptText(state, acting),
		year: state.year,
		round: state.round,
		period: P.currentPeriod(state),
		month: P.monthLabel(state),
		phase: state.phase,
		weather: state.weather,
		winner: state.winner,
		guidedSetup: state.guidedSetup,
		resolving: state.resolvingBattles,
		choosingStackLosses: state.choosingStackLosses,
		stats: stats(state),
		units: state.pieces.map(piece => unitView(state, piece)),
		casualties: state.casualties.slice(),
		cities: state.cityOwners,
		rails: state.railOwners,
		battles: state.battles.map((battle, index) => battleView(state, battle, index)),
		pending: pendingView(state, player),
		actions: {},
	}

	if (player === acting && !state.winner) {
		const actions = view.actions
		if (state.pending) {
			actions.choose = 1
			view.pending_options = pendingView(state, player).options
		} else if (state.choosingStackLosses) {
			actions.stack_loss = 1
			view.overstacks = R.overstacks(state, sideOfPhase(state)).map(hex => H.label(hex.q, hex.r))
		} else if (state.phase === "布置") {
			if (state.pendingDeployment.length) actions.deploy = 1
			else actions.end_phase = 1
		} else if (state.phase.endsWith(" · 移动")) {
			actions.move = 1
			actions.sea_move = 1
			actions.end_phase = 1
		} else if (state.phase.endsWith(" · 空降（仅雪天）")) {
			actions.drop = 1
			actions.end_phase = 1
		} else if (state.phase.endsWith(" · 战斗")) {
			if (state.resolvingBattles) {
				if (state.battles.some(battle => !battle.done)) actions.resolve_battle = 1
				else actions.end_phase = 1
			} else {
				actions.plan_attack = 1
				actions.set_hq = 1
				actions.end_phase = 1
			}
		} else if (state.phase.includes(" · 增援（") || state.phase === R.PARTISAN_PHASE) {
			if (state.pendingDeployment.length) actions.deploy = 1
			if (state.reinforcementChoices.length) actions.choose_reinforcement = 1
			actions.end_phase = 1
		} else if (state.phase.includes(" · 补充")) {
			actions.replace = 1
			actions.end_phase = 1
		} else {
			actions.end_phase = 1
		}

		// 待部署/补充/换装的展示数据
		if (state.pendingDeployment.length) {
			view.pending_deployment = state.pendingDeployment.map((item, index) => ({
				index,
				asset: item.asset,
				image: D.COUNTER_IMAGES[item.asset] || "",
				zone: item.zone,
			}))
		}
		if (state.reinforcementChoices.length) {
			view.reinforcement_choices = state.reinforcementChoices.slice()
			view.reinforcement_candidates = R.candidates(state).map(piece => ({
				id: piece.id,
				asset: piece.asset,
				label: H.label(piece.q, piece.r),
				image: D.COUNTER_IMAGES[piece.asset] || "",
			}))
		}
		const window = currentReplacement(state)
		if (window) {
			view.replacement = {
				limit: window.limit,
				spent: state.replacementSpent,
				axis: window.axisQuotas != null,
				candidates: state.casualties
					.map((asset, index) => ({ asset, index }))
					.filter(item => R.eligibleCasualty(state, item.index, window))
					.map(item => ({
						index: item.index,
						asset: item.asset,
						image: D.COUNTER_IMAGES[item.asset] || "",
						cost: window.costs ? window.costs[item.asset] || 1 : 1,
					})),
			}
		}
		if (state.phase === "苏军第一次行动 · 空降（仅雪天）" && state.weather === "降雪") {
			view.airborne_reserve = state.airborneReserve.slice()
		}
	}
	return view
}

function currentReplacement(state) {
	return state.replacementWindows.find(window => window.round === state.round && window.phase === state.phase) || null
}

function promptText(state, acting) {
	if (state.winner) return state.winner + "胜利"
	const sideName = acting === "Axis" ? "轴心" : acting === "Soviet" ? "苏联" : ""
	if (state.pending) {
		const battle = state.battles[state.pending.battleIndex]
		return sideName + "：" + (state.pending.type === "loss" ? "选择损失单位" : "选择撤退格")
			+ (battle ? "（" + H.label(battle.target.q, battle.target.r) + "）" : "")
	}
	if (state.choosingStackLosses) return sideName + "：选择超堆叠损失单位"
	if (state.phase === "布置") return sideName + "：部署初始部队"
	if (state.phase.endsWith(" · 战斗")) return sideName + (state.resolvingBattles ? "：结算战斗" : "：制定攻势")
	if (state.phase.endsWith(" · 移动")) return sideName + "：移动部队"
	if (state.phase.endsWith(" · 空降（仅雪天）")) return sideName + "：空降"
	if (state.phase.includes(" · 增援（")) return sideName + "：部署增援"
	if (state.phase.includes(" · 补充")) return sideName + "：补充部队"
	if (state.phase === R.PARTISAN_PHASE) return sideName + "：部署游击队"
	if (state.phase === "回合结束") return sideName + "：结束回合"
	return state.phase
}

// ---------------------------------------------------------------- action

function requireTurn(state, player) {
	if (state.winner) throw new Error("对局已结束")
	if (player !== actingSide(state)) throw new Error("还没轮到你")
}

function commit(state) {
	state.active = actingSide(state)
	return state
}

function sideRole(state) {
	return S.SIDE_ROLE[sideOfPhase(state)]
}

// 找到下一个需要玩家决策的损失/撤退；同时把已完成的战斗标记 done
function nextPending(state) {
	for (let i = 0; i < state.battles.length; i++) {
		const battle = state.battles[i]
		if (battle.done || battle.result == null) continue
		if (battle.loseAttack || battle.loseDefense) {
			const choices = C.lossChoices(state, battle)
			if (choices.length) {
				return {
					type: "loss",
					stage: "loss",
					side: battle.loseAttack ? sideRole(state) : S.SIDE_ROLE[S.OPPOSITE[sideOfPhase(state)]],
					battleIndex: i,
					options: choices.map(piece => ({
						id: piece.id,
						asset: piece.asset,
						label: H.label(piece.q, piece.r),
						image: D.COUNTER_IMAGES[piece.asset] || "",
					})),
				}
			}
		}
		const retreating = state.pieces.filter(piece => battle.retreat.includes(piece.id))
		for (const piece of retreating) {
			const hexes = C.retreats(state, battle, piece)
			if (!hexes.length) continue
			return {
				type: "retreat",
				stage: "retreat",
				side: S.SIDE_ROLE[D.sideOf(piece.asset)],
				battleIndex: i,
				options: [{
					id: piece.id,
					asset: piece.asset,
					label: H.label(piece.q, piece.r),
					image: D.COUNTER_IMAGES[piece.asset] || "",
					hexes: hexes.map(hex => H.label(hex.q, hex.r)),
				}],
			}
		}
		battle.done = true
	}
	return null
}

function finishPhase(state) {
	P.advance(state)
	// 进入移动阶段：重置该方单位的移动状态（照抄电子版 AdvancePhase）
	if (state.phase.endsWith(" · 移动")) {
		const side = state.phase.startsWith("苏军") ? "苏方" : "德方"
		for (const piece of state.pieces) {
			if (D.sideOf(piece.asset) !== side) continue
			piece.movementSpent = 0
			piece.movementEnded = false
			piece.trail = []
		}
	}
	// 每阶段清空补充/换装计数（照抄电子版 AdvancePhase）
	state.replacementSpent = 0
	state.workerCitiesUsed = []
	state.rebuiltThisPhase = []
	R.enter(state)
	return commit(state)
}

exports.action = function (state, player, action, arg) {
	if (player !== "Axis" && player !== "Soviet") throw new Error("观战者不能操作")
	requireTurn(state, player)
	const side = S.ROLE_SIDE[player]

	if (action === "choose") {
		if (!state.pending) throw new Error("当前没有待选择事项")
		if (player !== state.pending.side) throw new Error("还没轮到你选择")
		const battle = state.battles[state.pending.battleIndex]
		const piece = state.pieces.find(item => item.id === (arg && arg.unit))
		if (!battle || !piece) throw new Error("无效选择")
		if (state.pending.type === "loss") {
			if (!C.lose(state, battle, piece)) throw new Error("该单位不能作为损失")
		} else {
			const hex = H.fromLabel(arg && arg.hex)
			if (!hex || !C.retreatTo(state, battle, piece, hex)) throw new Error("该单位不能撤退到这里")
		}
		state.pending = null
		const next = nextPending(state)
		if (next) state.pending = next
		return commit(state)
	}

	if (action === "end_phase") {
		if (state.pending) throw new Error("请先完成当前选择")
		if (state.choosingStackLosses) throw new Error("请先选择超堆叠损失")

		if (state.phase === "布置") {
			if (state.pendingDeployment.length) throw new Error("请部署全部单位后再结束布置")
			state.guidedSetup = false
			return finishPhase(state)
		}

		if (state.phase.endsWith(" · 战斗")) {
			if (!state.resolvingBattles) {
				const problem = C.planProblem(state)
				if (problem) throw new Error(problem.why)
				if (!state.battles.some(battle => battle.attackers.length)) {
					state.battles = []
					return finishPhase(state)
				}
				C.mergePlan(state)
				state.resolvingBattles = true
				return commit(state)
			}
			if (state.battles.some(battle => !battle.done)) throw new Error("仍有未结算战斗")
			state.resolvingBattles = false
			state.battles = []
			return finishPhase(state)
		}

		if (state.phase.endsWith(" · 移动")) {
			const over = R.overstacks(state, sideOfPhase(state))
			if (over.length) {
				state.choosingStackLosses = true
				return commit(state)
			}
		}

		if (state.phase.includes(" · 增援（") || state.phase === R.PARTISAN_PHASE) {
			if (state.reinforcementChoices.length) throw new Error("请先完成换装/撤离选择")
			const deployable = state.pendingDeployment.filter(item => item.allowed.some(label => {
				const hex = H.fromLabel(label)
				return hex && M.canPlace(state, item.asset, hex)
			}))
			if (deployable.length) throw new Error("请部署全部单位后再结束阶段")
			if (state.pendingDeployment.length) R.holdBlocked(state)
		}

		return finishPhase(state)
	}

	if (action === "stack_loss") {
		if (!state.choosingStackLosses) throw new Error("当前不需要选择超堆叠损失")
		const piece = state.pieces.find(item => item.id === (arg && arg.unit))
		if (!piece || !R.stackLoss(state, piece, sideOfPhase(state))) throw new Error("该单位不能移除")
		return commit(state)
	}

	if (action === "move") {
		if (!state.phase.endsWith(" · 移动")) throw new Error("现在不是移动阶段")
		const piece = state.pieces.find(item => item.id === (arg && arg.unit))
		const hex = H.fromLabel(arg && arg.hex)
		if (!piece || !hex) throw new Error("无效移动")
		if (D.sideOf(piece.asset) !== sideOfPhase(state)) throw new Error("不是本方单位")
		if (arg.kind === "rail") {
			const routes = M.railRoutes(state, piece)
			const path = routes[H.label(hex.q, hex.r)]
			if (!path) throw new Error("该格不能铁路移动")
			M.railMove(state, piece, path)
		} else {
			const routes = M.routes(state, piece)
			const path = routes[H.label(hex.q, hex.r)]
			if (!path) throw new Error("该格不能移动到达")
			const zones = M.enemyZones(state, D.sideOf(piece.asset))
			for (const step of path) {
				const from = { q: piece.q, r: piece.r }
				const stop = M.endsMove(state, piece, from, step, zones)
				piece.trail.push(from)
				piece.q = step.q
				piece.r = step.r
				piece.movementSpent++
				P.capture(state, piece)
				if (state.winner) break
				if (stop) break
			}
			if (state.winner) return commit(state)
		}
		R.observe(state)
		return commit(state)
	}

	if (action === "sea_move") {
		if (!state.phase.endsWith(" · 移动")) throw new Error("现在不是移动阶段")
		const piece = state.pieces.find(item => item.id === (arg && arg.unit))
		const hex = H.fromLabel(arg && arg.hex)
		if (!piece || !hex) throw new Error("无效海运")
		if (D.sideOf(piece.asset) !== sideOfPhase(state)) throw new Error("不是本方单位")
		const invasion = !!arg.invasion
		if (!M.seaResolve(state, piece, H.label(hex.q, hex.r), invasion, S.die(state)))
			throw new Error("该格不能海运到达")
		R.observe(state)
		return commit(state)
	}

	if (action === "drop") {
		if (!M.dropPhase(state)) throw new Error("现在不是空降阶段")
		const asset = arg && arg.asset
		const hex = H.fromLabel(arg && arg.hex)
		if (!asset || !hex) throw new Error("无效空降")
		const index = state.airborneReserve.indexOf(asset)
		if (index < 0) throw new Error("该伞兵不在预备队")
		if (!M.dropCells(state, asset).includes(H.label(hex.q, hex.r))) throw new Error("该格不能空降")
		state.airborneReserve.splice(index, 1)
		const piece = S.newPiece(state, asset, hex.q, hex.r)
		state.pieces.push(piece)
		P.capture(state, piece)
		S.log(state, "> " + D.unitName(asset) + " 空降至 " + H.label(hex.q, hex.r))
		return commit(state)
	}

	if (action === "plan_attack") {
		if (!state.phase.endsWith(" · 战斗") || state.resolvingBattles) throw new Error("现在不是战斗计划阶段")
		const hex = H.fromLabel(arg && arg.hex)
		if (!hex) throw new Error("无效目标")
		if (!S.piecesAt(state, hex).some(piece => D.sideOf(piece.asset) && D.sideOf(piece.asset) !== sideOfPhase(state)))
			throw new Error("目标格没有敌军")
		let battle = state.battles.find(item => C.sameHex(item.target, hex))
		if (!battle) {
			battle = {
				target: hex,
				otherTargets: [],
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
			state.battles.push(battle)
		}
		let units = C.adjacentAttackers(state, hex)
		if (arg && arg.unit) {
			units = units.filter(piece => piece.id === arg.unit)
			// 改派：从其他战斗移除该单位
			for (const other of state.battles) {
				if (other === battle) continue
				other.attackers = other.attackers.filter(id => id !== (arg && arg.unit))
			}
		} else {
			// 左键：只加入尚未分配到任何战斗的单位（电子版 CombatClick 行为）
			units = units.filter(piece => !state.battles.some(other => other.attackers.includes(piece.id)))
		}
		if (!units.length) throw new Error("该格没有符合条件的相邻攻击单位")
		for (const piece of units) {
			if (battle.attackers.includes(piece.id)) continue
			battle.attackers.push(piece.id)
		}
		return commit(state)
	}

	if (action === "unplan_attack") {
		const hex = H.fromLabel(arg && arg.hex)
		const battle = state.battles.find(item => C.sameHex(item.target, hex))
		if (!battle) throw new Error("该格没有战斗计划")
		if (arg && arg.unit) battle.attackers = battle.attackers.filter(id => id !== arg.unit)
		else battle.attackers = []
		if (!battle.attackers.length) state.battles.splice(state.battles.indexOf(battle), 1)
		return commit(state)
	}

	if (action === "set_hq") {
		if (!state.phase.endsWith(" · 战斗") || state.resolvingBattles) throw new Error("现在不是战斗计划阶段")
		const hex = H.fromLabel(arg && arg.target)
		const battle = state.battles.find(item => C.sameHex(item.target, hex))
		if (!battle) throw new Error("该格没有战斗计划")
		if (!arg || arg.unit == null) {
			battle.hq = null
			return commit(state)
		}
		const hq = C.headquarters(state, battle).find(piece => piece.id === arg.unit)
		if (!hq) throw new Error("该总部不能支援此战斗")
		battle.hq = hq.id
		// 链内其他战斗清空 HQ（电子版 NormalizeSupport）
		for (const other of C.linkedBattles(state, battle))
			if (other !== battle) other.hq = null
		S.log(state, "> " + D.unitName(hq.asset) + " 支援 " + H.label(hex.q, hex.r) + "（+3 列）")
		return commit(state)
	}

	if (action === "resolve_battle") {
		if (!state.resolvingBattles) throw new Error("尚未开始战斗结算")
		if (state.pending) throw new Error("请先完成当前选择")
		const hex = H.fromLabel(arg && arg.target)
		const index = state.battles.findIndex(battle => !battle.done && C.targetsOf(battle).some(target => C.sameHex(target, hex)))
		if (index < 0) throw new Error("该格没有待结算战斗")
		C.resolve(state, state.battles[index])
		const next = nextPending(state)
		if (next) state.pending = next
		return commit(state)
	}

	if (action === "deploy") {
		const asset = arg && arg.asset
		const hex = H.fromLabel(arg && arg.hex)
		if (!asset || !hex) throw new Error("无效部署")
		const index = state.pendingDeployment.findIndex(item => item.asset === asset)
		if (index < 0) throw new Error("该单位不在待部署队列")
		const item = state.pendingDeployment[index]
		const label = H.label(hex.q, hex.r)
		if (!item.allowed.includes(label)) throw new Error("该格不在部署区")
		if (!M.canPlace(state, asset, hex)) throw new Error("该格不能放置")
		state.pendingDeployment.splice(index, 1)
		const piece = S.newPiece(state, asset, hex.q, hex.r)
		if (state.phase.includes(" · 增援（") && state.phase.includes("第一次行动"))
			piece.freeRailRound = state.round
		state.pieces.push(piece)
		P.capture(state, piece)
		return commit(state)
	}

	if (action === "choose_reinforcement") {
		if (!state.reinforcementChoices.length) throw new Error("当前没有换装/撤离选择")
		const piece = state.pieces.find(item => item.id === (arg && arg.unit))
		if (!piece || !R.choose(state, piece)) throw new Error("该单位不能选择")
		return commit(state)
	}

	if (action === "replace") {
		const window = currentReplacement(state)
		if (!window) throw new Error("当前没有补员窗口")
		const hex = H.fromLabel(arg && arg.hex)
		if (!hex) throw new Error("无效补员格")
		if (!R.replaceAt(state, window, arg.index, H.label(hex.q, hex.r))) throw new Error("该补员无效")
		return commit(state)
	}

	if (action === "end_turn") {
		if (state.phase !== "回合结束") throw new Error("现在不是回合结束阶段")
		return finishPhase(state)
	}

	throw new Error("未知操作：" + action)
}

// ---------------------------------------------------------------- query

exports.query = function (state, player, q, params) {
	if (player !== "Axis" && player !== "Soviet") return null
	if (q === "unit") {
		const piece = state.pieces.find(item => item.id === (params && params.unit))
		if (!piece || D.sideOf(piece.asset) !== S.ROLE_SIDE[player])
			return { unit: params && params.unit, reachable: [], rail: [], sea: [], movementLeft: 0 }
		const routes = M.routes(state, piece)
		const rail = M.railRoutes(state, piece)
		const sea = M.seaTargets(state, piece, false)
		const invasion = M.seaTargets(state, piece, true)
		return {
			unit: piece.id,
			reachable: Object.keys(routes),
			rail: Object.keys(rail),
			sea: [...sea.entries()].map(([label, chance]) => ({ label, chance })),
			invasion: [...invasion.entries()].map(([label, chance]) => ({ label, chance })),
			drop: piece.asset.startsWith("苏联/ru_12(") ? M.dropCells(state, piece.asset) : [],
			movementLeft: Math.max(0, M.allowance(state, piece) - piece.movementSpent),
		}
	}
	if (q === "battle") {
		const hex = H.fromLabel(params && params.target)
		if (!hex) return null
		let battle = state.battles.find(item => C.sameHex(item.target, hex))
		if (!battle) {
			battle = {
				target: hex,
				otherTargets: [],
				attacksAt: {},
				attackers: C.adjacentAttackers(state, hex).map(piece => piece.id),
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
		const result = C.column(state, battle)
		const hqs = C.headquarters(state, battle).map(piece => ({
			id: piece.id,
			asset: piece.asset,
			label: H.label(piece.q, piece.r),
		}))
		return {
			target: H.label(hex.q, hex.r),
			attack: result.attack,
			defense: result.defense,
			odds: C.roundedOdds(result.attack, result.defense),
			column: result.column,
			header: result.column >= 0 ? C.HEADERS[result.column] : "低于 1:6",
			hq: hqs,
			crt: result.column >= 0 ? C.CRT.map(row => row[result.column]) : [],
		}
	}
	if (q === "deploy") {
		const asset = params && params.asset
		const index = state.pendingDeployment.findIndex(item => item.asset === asset)
		if (index < 0) return null
		const item = state.pendingDeployment[index]
		return {
			asset,
			zone: item.zone,
			hexes: item.allowed.filter(label => {
				const hex = H.fromLabel(label)
				return hex && M.canPlace(state, asset, hex)
			}),
		}
	}
	if (q === "casualties") {
		return state.casualties.map((asset, index) => ({ index, asset, image: D.COUNTER_IMAGES[asset] || "" }))
	}
	if (q === "replacement") {
		const window = currentReplacement(state)
		if (!window || !params) return null
		const asset = state.casualties[params.index]
		if (!asset) return null
		return { hexes: R.replacementCells(state, window, asset) }
	}
	if (q === "drop") {
		return { hexes: M.dropCells(state, params && params.asset) }
	}
	return null
}

// ---------------------------------------------------------------- finish / dont_snap

exports.finish = function (state, result, message) {
	state.winner = result || state.winner
	state.state = "game_over"
	state.active = "None"
	state.result = result
	if (message) S.log(state, ".h1 " + message)
	return state
}

exports.dont_snap = function (state) {
	return !!state.pending
}
