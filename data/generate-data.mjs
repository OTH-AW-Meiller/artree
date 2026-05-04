import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const outputPath = resolve(__dirname, "nobility-graph.json");

const houses = [
  "Falkenwald",
  "Nordhain",
  "Silbersee",
  "Rosenmark",
  "Dornburg",
  "Goldenau"
];

const maleFirstNames = [
  "Albrecht",
  "Leopold",
  "Ferdinand",
  "Konrad",
  "Wilhelm",
  "Theodor",
  "Rudolf",
  "Otto",
  "Karl",
  "Friedrich"
];

const femaleFirstNames = [
  "Eleonore",
  "Mathilde",
  "Isolde",
  "Johanna",
  "Theresia",
  "Adelheid",
  "Louise",
  "Clara",
  "Beatrix",
  "Helene"
];

const titlesByGender = {
  m: ["Herzog", "Graf", "Fürst", "Baron"],
  f: ["Herzogin", "Gräfin", "Fürstin", "Baronin"]
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function makeNode(index) {
  const gender = Math.random() < 0.5 ? "m" : "f";
  const firstName = gender === "m" ? pick(maleFirstNames) : pick(femaleFirstNames);
  const house = pick(houses);
  const title = `${pick(titlesByGender[gender])} von ${house}`;

  return {
    id: `n${index}`,
    name: `${firstName} von ${house}`,
    house,
    title,
    gender
  };
}

function addLink(links, source, target, relationship) {
  if (source === target) {
    return;
  }

  const keyA = `${source}:${target}:${relationship}`;
  const keyB = `${target}:${source}:${relationship}`;
  if (links.some((l) => l.key === keyA || l.key === keyB)) {
    return;
  }

  links.push({
    key: keyA,
    source,
    target,
    relationship
  });
}

function buildGraph(nodeCount = 34) {
  const nodes = Array.from({ length: nodeCount }, (_, i) => makeNode(i + 1));
  const links = [];

  const houseMap = new Map();
  for (const n of nodes) {
    if (!houseMap.has(n.house)) {
      houseMap.set(n.house, []);
    }
    houseMap.get(n.house).push(n);
  }

  for (const [, members] of houseMap.entries()) {
    for (let i = 0; i < members.length - 1; i += 1) {
      if (Math.random() < 0.55) {
        addLink(links, members[i].id, members[i + 1].id, "sibling");
      }
    }
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const source = nodes[i];

    if (Math.random() < 0.38) {
      const sameHouse = nodes.filter((n) => n.house === source.house && n.id !== source.id);
      if (sameHouse.length > 0) {
        const target = pick(sameHouse);
        addLink(links, source.id, target.id, "parent-child");
      }
    }

    if (Math.random() < 0.22) {
      const otherHouses = nodes.filter((n) => n.house !== source.house && n.id !== source.id);
      if (otherHouses.length > 0) {
        addLink(links, source.id, pick(otherHouses).id, "alliance");
      }
    }

    if (Math.random() < 0.18) {
      const candidates = nodes.filter((n) => n.house !== source.house && n.gender !== source.gender);
      if (candidates.length > 0) {
        addLink(links, source.id, pick(candidates).id, "spouse");
      }
    }
  }

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      theme: "Verwandtschaftsbeziehungen im Adel",
      nodeCount: nodes.length,
      linkCount: links.length
    },
    nodes,
    links: links.map(({ key, ...rest }) => rest)
  };
}

const graph = buildGraph();
writeFileSync(outputPath, `${JSON.stringify(graph, null, 2)}\n`, "utf8");
console.log(`Datei erzeugt: ${outputPath}`);
