"use strict"

// Game 状态（字段照抄电子版 Game 类）与确定性随机数。

const D = require("./data.js")

const SIDES = ["德方", "苏方"]
const SIDE_ROLE = { 德方: "Axis", 苏方: "Soviet" }
const ROLE_SIDE = { Axis: "德方", Soviet: "苏方" }
const SIDE_CN = { 德方: "轴心", 苏方: "苏联" }
const OPPOSITE = { 德方: "苏方", 苏方: "德方" }

function hashSeed(seed) {
	if (typeof seed === "number" && Number.isFinite(seed))
		return (seed >>> 0) || 1
	const text = String(seed == null ? "" : seed)
	let h = 2166136261
	for (let i = 0; i < text.length; i++)
		h = Math.imul(h ^ text.charCodeAt(i), 16777619)
	return (h >>> 0) || 1
}

// mulberry32，状态存在 state.rng，保证回放确定
function nextInt(state, min, max) {
	let s = (state.rng >>> 0) + 0x6D2B79F5
	state.rng = s >>> 0
	let t = s
	t = Math.imul(t ^ (t >>> 15), t | 1)
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
	const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296
	return min + Math.floor(r * (max - min))
}

function die(state) {
	return nextInt(state, 1, 7)
}

function log(state, text) {
	if (!state.log) state.log = []
	state.log.push(text)
	while (state.log.length > 500) state.log.shift()
}

function newPiece(state, asset, q, r) {
	state.nextPieceId = (state.nextPieceId || 0) + 1
	return {
		id: state.nextPieceId,
		asset,
		q,
		r,
		trail: [],
		movementSpent: 0,
		movementEnded: false,
		isolationExemptThrough: 0,
		freeRailRound: null,
	}
}

function newState(seed) {
	return {
		format: 3,
		seed: String(seed == null ? "" : seed),
		rng: hashSeed(seed),
		nextPieceId: 0,
		year: 1941,
		round: 1,
		period: 0,
		phase: "布置",
		weather: "待设定",
		lastWeather: "",
		lastPeriod: 0,
		winner: null,
		active: "Axis",
		pieces: [],
		cityOwners: {},
		railOwners: {},
		axisRailCapturedRound: {},
		axisRailUsed: 0,
		sovietRailUsed: 0,
		balticPortUsed: false,
		balticCoastUsed: false,
		axisBlackSeaUsed: false,
		sovietBlackSeaUsed: false,
		choosingStackLosses: false,
		airborneReserve: [],
		battles: [],
		usedHQ: [],
		resolvingBattles: false,
		axisLandingsUsed: 0,
		sovietLandingsUsed: 0,
		stukasUsed: 0,
		log: [],
		guidedSetup: true,
		pendingDeployment: [],
		arrivals: [],
		replacementWindows: [],
		casualties: [],
		surrendered: [],
		unidentifiedSurrenders: {},
		workerCitiesUsed: [],
		replacementSpent: 0,
		arrivalPhaseProcessed: null,
		triggeredEvents: [],
		withdrawnArmor: [],
		reinforcementChoices: [],
		partisanStrength: 0,
		rebuiltThisPhase: [],
		pending: null,
	}
}

// 从 data.setup 落地初始 91 棋子与城市/铁路归属。
function setupFromData(state) {
	for (const item of D.SETUP.pieces)
		state.pieces.push(newPiece(state, item.asset, item.q, item.r))

	// 城市归属：模板值优先，其余目标格按电子版默认规则
	for (const [hex, owner] of Object.entries(D.SETUP.cityOwners))
		state.cityOwners[hex] = owner
	for (const tile of D.TILES) {
		if (!D.isObjective(tile.label)) continue
		if (state.cityOwners[tile.label] != null) continue
		let owner = D.AXIS_DEFAULT_CITIES.has(tile.label) ? "德方" : "苏方"
		if (tile.terrain.includes("油田") && state.railOwners[tile.label])
			owner = state.railOwners[tile.label]
		state.cityOwners[tile.label] = owner
	}

	// 铁路归属：按苏联领土判定（Terrain.initialRail）
	for (const [hex, owner] of D.INITIAL_RAIL_OWNER)
		state.railOwners[hex] = owner
}

function clone(state) {
	return JSON.parse(JSON.stringify(state))
}

function restore(state, snapshot) {
	for (const key of Object.keys(state)) delete state[key]
	Object.assign(state, JSON.parse(JSON.stringify(snapshot)))
	return state
}

function pieceById(state, id) {
	return state.pieces.find(piece => piece.id === id) || null
}

function piecesAt(state, hex) {
	return state.pieces.filter(piece => piece.q === hex.q && piece.r === hex.r)
}

module.exports = {
	SIDES,
	SIDE_ROLE,
	ROLE_SIDE,
	SIDE_CN,
	OPPOSITE,
	hashSeed,
	nextInt,
	die,
	log,
	newState,
	newPiece,
	setupFromData,
	clone,
	restore,
	pieceById,
	piecesAt,
}
