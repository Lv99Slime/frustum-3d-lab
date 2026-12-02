import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// Build closed base manifold meshes (watertight for exact arbitrary plane slicing & volume)
export function buildClosedSolidGeometry(kind, baseVal, totalH, scale) {
  const HVis = totalH * scale;

  if (kind === 'vase') {
    const segR = 56;
    const rings = 36;
    const baseScale = 1.55;
    const vaseR = (u) => baseScale * Math.max(0.24, 0.62 + 0.38 * Math.sin(u * Math.PI * 1.32 + 0.25) - 0.16 * Math.cos(u * Math.PI * 2.5));

    const ringPts = [];
    for (let r = 0; r <= rings; r++) {
      const u = r / rings;
      const rad = vaseR(u);
      const y = u * HVis;
      const row = [];
      for (let i = 0; i < segR; i++) {
        const a = (2 * Math.PI * i) / segR;
        row.push(new THREE.Vector3(rad * Math.cos(a), y, rad * Math.sin(a)));
      }
      ringPts.push(row);
    }

    const tris = [];
    const cBot = new THREE.Vector3(0, 0, 0);
    const cTop = new THREE.Vector3(0, HVis, 0);
    // Outward-facing CCW triangles
    for (let i = 0; i < segR; i++) {
      const ni = (i + 1) % segR;
      tris.push([cBot, ringPts[0][ni], ringPts[0][i]]);
      tris.push([cTop, ringPts[rings][i], ringPts[rings][ni]]);
    }
    for (let r = 0; r < rings; r++) {
      for (let i = 0; i < segR; i++) {
        const ni = (i + 1) % segR;
        tris.push([ringPts[r][i], ringPts[r][ni], ringPts[r + 1][ni]]);
        tris.push([ringPts[r][i], ringPts[r + 1][ni], ringPts[r + 1][i]]);
      }
    }
    return { tris, HVis, rBotVis: 1.55, sides: segR, smooth: true };
  }

  let sides = 4, circumR = baseVal / Math.SQRT2, rot = Math.PI / 4, smooth = false;
  if (kind === 'tri') { sides = 3; circumR = baseVal / (2 * Math.sin(Math.PI / 3)); rot = Math.PI / 2; }
  else if (kind === 'hex') { sides = 6; circumR = baseVal; rot = Math.PI / 6; }
  else if (kind === 'cone') { sides = 64; circumR = baseVal; rot = 0; smooth = true; }

  const rBotVis = circumR * scale;
  const bot = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (2 * Math.PI * i) / sides;
    bot.push(new THREE.Vector3(rBotVis * Math.cos(a), 0, rBotVis * Math.sin(a)));
  }
  const cBot = new THREE.Vector3(0, 0, 0);
  const vApex = new THREE.Vector3(0, HVis, 0);

  const tris = [];
  for (let i = 0; i < sides; i++) {
    const ni = (i + 1) % sides;
    // Bottom face (normal -Y): CCW seen from below is (cBot, bot[i], bot[ni])?
    // Wait: bot[0]=(R,0,0), bot[1]=(0,0,R): (bot[1]-cBot)x(bot[0]-cBot) = (0,0,R)x(R,0,0) = (0,R^2,0) (+Y).
    // So outward -Y normal is [cBot, bot[0], bot[1]] -> (R,0,0)x(0,0,R) = (0,-R^2,0)!
    tris.push([cBot, bot[i], bot[ni]]);
    // Side face (outward normal): (bot[ni]-bot[i]) x (vApex-bot[i]) -> let's check i=0:
    // bot[0]=(R,0,0), bot[1]=(0,0,R), vApex=(0,H,0): (bot[0]-vApex)x(bot[1]-vApex) = (R,-H,0)x(0,-H,R) = (-HR, -R^2, -HR) inward!
    // So [bot[i], vApex, bot[ni]] has outward normal (+HR, +R^2, +HR)!
    tris.push([bot[i], vApex, bot[ni]]);
  }
  return { tris, HVis, rBotVis, sides, smooth };
}

// Signed tetrahedral volume of closed triangle list
export function computeSignedVolume(tris) {
  let vol = 0;
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    vol += (a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)) / 6;
  }
  return Math.abs(vol);
}

// General 3D Plane Clipper: planeNormal points toward "Upper / Cut-Off" side
// Signed distance d(p) = (p - planePoint) . planeNormal
// d <= 0 => Lower kept body; d >= 0 => Upper cut-off piece
export function sliceTrianglesByPlane(tris, planePoint, planeNormal) {
  const lowerTris = [];
  const upperTris = [];
  const cutEdges = [];
  const EPS = 1e-6;

  const dist = (p) => (p.x - planePoint.x) * planeNormal.x + (p.y - planePoint.y) * planeNormal.y + (p.z - planePoint.z) * planeNormal.z;
  const lerpPt = (p1, p2, d1, d2) => {
    const t = d1 / (d1 - d2);
    return new THREE.Vector3(p1.x + (p2.x - p1.x) * t, p1.y + (p2.y - p1.y) * t, p1.z + (p2.z - p1.z) * t);
  };

  const clipPoly = (poly, keepPositive) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const nxt = poly[(i + 1) % poly.length];
      const dc = keepPositive ? dist(cur) : -dist(cur);
      const dn = keepPositive ? dist(nxt) : -dist(nxt);
      const curIn = dc >= -EPS;
      const nxtIn = dn >= -EPS;
      if (curIn && nxtIn) {
        out.push(nxt);
      } else if (curIn && !nxtIn) {
        out.push(lerpPt(cur, nxt, dc, dn));
      } else if (!curIn && nxtIn) {
        out.push(lerpPt(cur, nxt, dc, dn));
        out.push(nxt);
      }
    }
    return out;
  };

  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i];
    const lowP = clipPoly(tri, false);
    for (let k = 1; k + 1 < lowP.length; k++) lowerTris.push([lowP[0], lowP[k], lowP[k + 1]]);

    const upP = clipPoly(tri, true);
    for (let k = 1; k + 1 < upP.length; k++) upperTris.push([upP[0], upP[k], upP[k + 1]]);

    // Collect intersection segment on plane for cross-section cap
    const onPlane = [];
    for (let e = 0; e < 3; e++) {
      const p1 = tri[e], p2 = tri[(e + 1) % 3];
      const d1 = dist(p1), d2 = dist(p2);
      if ((d1 < -EPS && d2 > EPS) || (d1 > EPS && d2 < -EPS)) {
        onPlane.push(lerpPt(p1, p2, d1, d2));
      } else if (Math.abs(d1) <= EPS) {
        onPlane.push(p1.clone());
      }
    }
    if (onPlane.length >= 2) cutEdges.push(onPlane[0], onPlane[1]);
  }

  // Build convex/star cross-section cap around centroid sorted by angle in plane basis
  const capLowerTris = [];
  const capUpperTris = [];
  if (cutEdges.length >= 6) {
    const center = new THREE.Vector3();
    cutEdges.forEach((p) => center.add(p));
    center.multiplyScalar(1 / cutEdges.length);

    // Orthonormal basis (u, v) on plane such that u x v == planeNormal
    const ref = Math.abs(planeNormal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const uAxis = new THREE.Vector3().crossVectors(ref, planeNormal).normalize();
    const vAxis = new THREE.Vector3().crossVectors(planeNormal, uAxis).normalize();

    const uniquePts = [];
    for (const p of cutEdges) {
      if (!uniquePts.some((q) => q.distanceToSquared(p) < 1e-6)) uniquePts.push(p);
    }
    uniquePts.sort((a, b) => {
      const aa = Math.atan2(a.clone().sub(center).dot(vAxis), a.clone().sub(center).dot(uAxis));
      const ab = Math.atan2(b.clone().sub(center).dot(vAxis), b.clone().sub(center).dot(uAxis));
      return aa - ab;
    });

    if (uniquePts.length >= 3) {
      for (let i = 0; i < uniquePts.length; i++) {
        const p1 = uniquePts[i];
        const p2 = uniquePts[(i + 1) % uniquePts.length];
        // uAxis x vAxis = +planeNormal (outward normal for lower piece's top cut face!)
        capLowerTris.push([center, p1, p2]);
        // -planeNormal is outward normal for upper piece's bottom cut face!
        capUpperTris.push([center, p2, p1]);
      }
    }
  }

  const allLower = lowerTris.concat(capLowerTris);
  const allUpper = upperTris.concat(capUpperTris);

  return {
    lowerBodyGeo: trisToBufferGeometry(lowerTris, true),
    lowerCapGeo: trisToBufferGeometry(capLowerTris, false),
    upperBodyGeo: trisToBufferGeometry(upperTris, true),
    upperCapGeo: trisToBufferGeometry(capUpperTris, false),
    volLower: computeSignedVolume(allLower),
    volUpper: computeSignedVolume(allUpper)
  };
}

export function trisToBufferGeometry(tris, weldForSmooth = false) {
  const arr = new Float32Array(tris.length * 9);
  let k = 0;
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    arr[k++] = a.x; arr[k++] = a.y; arr[k++] = a.z;
    arr[k++] = b.x; arr[k++] = b.y; arr[k++] = b.z;
    arr[k++] = c.x; arr[k++] = c.y; arr[k++] = c.z;
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  if (weldForSmooth && tris.length > 24) {
    g = mergeVertices(g, 1e-4);
  }
  g.computeVertexNormals();
  return g;
}
