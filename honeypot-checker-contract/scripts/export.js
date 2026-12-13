const { writeFileSync } = require("fs");
const { join } = require("path");
const { artifacts } = require("hardhat");

async function main() {
  const { abi, deployedBytecode } = await artifacts.readArtifact("HoneypotChecker");

  writeFileSync(
    join(__dirname, "../../example/HoneypotChecker.json"),
    JSON.stringify({ abi, deployedBytecode }, null, 2) + "\n"
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
