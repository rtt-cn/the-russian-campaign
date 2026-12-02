"use strict"

// 电子版 Hex.cs 的移植：odd-q（列偏移）坐标，q 0..42，r 0..31。
// 格号 = 字母列（A..Z, AA..QQ）+ 两位行号，例如 A01、R09、E31、QQ31。

const COLS = 43
const ROWS = 32

const GEOMETRY = require("./root-data.js").geometry

function onBoard(q, r) {
	return q >= 0 && q < COLS && r >= 0 && r < ROWS - (1 - (q & 1))
}

function label(q, r) {
	return String.fromCharCode(65 + (q % 26)).repeat(Math.floor(q / 26) + 1) + String(r + 1).padStart(2, "0")
}

function fromLabel(text) {
	if (!text) return null
	const m = /^([A-Z]+)(\d{2})$/.exec(String(text).trim())
	if (!m) return null
	const q = (m[1].length - 1) * 26 + (m[1].charCodeAt(0) - 65)
	const r = parseInt(m[2], 10) - 1
	if (!onBoard(q, r)) return null
	return { q, r }
}

function key(q, r) {
	return q + "," + r
}

function keyOf(hex) {
	return key(hex.q, hex.r)
}

// odd-q 六邻居（与电子版 Hex.DistanceTo 一致）
function neighbor(q, r, dir) {
	const odd = q & 1
	switch (dir) {
	case 0: return { q: q + 1, r: r }
	case 1: return { q: q + 1, r: odd ? r - 1 : r + 1 }
	case 2: return { q: q, r: r + 1 }
	case 3: return { q: q - 1, r: odd ? r - 1 : r + 1 }
	case 4: return { q: q - 1, r: r }
	case 5: return { q: q, r: r - 1 }
	default: return { q, r }
	}
}

function neighbors(hex) {
	const result = []
	for (let dir = 0; dir < 6; dir++) {
		const next = neighbor(hex.q, hex.r, dir)
		if (onBoard(next.q, next.r)) result.push(next)
	}
	return result
}

function distance(a, b) {
	const dq = a.q - b.q
	const dr = (a.r - Math.ceil(a.q / 2)) - (b.r - Math.ceil(b.q / 2))
	const ds = -dq - dr
	return (Math.abs(dq) + Math.abs(ds) + Math.abs(dr)) / 2
}

function adjacent(a, b) {
	return distance(a, b) === 1
}

function center(hex) {
	return {
		x: GEOMETRY.x0 + hex.q * GEOMETRY.dx,
		y: GEOMETRY.y0 + (hex.r + (1 - (hex.q & 1)) * 0.5) * GEOMETRY.dy,
	}
}

function pairKey(a, b) {
	return a < b ? a + "|" + b : b + "|" + a
}

function edgeKey(a, b) {
	return pairKey(label(a.q, a.r), label(b.q, b.r))
}

module.exports = {
	COLS,
	ROWS,
	GEOMETRY,
	onBoard,
	label,
	fromLabel,
	key,
	keyOf,
	neighbor,
	neighbors,
	distance,
	adjacent,
	center,
	pairKey,
	edgeKey,
}
