"use strict";

// Common read/watch interface; source formats and profile layouts stay separate.
const xlln = require("./xlivelessness");
const bridge = require("./xlive-steamworks");
const legacy = {
  PLATFORM: xlln.XLIVELESSNESS_PLATFORM,
  activeFields: { file: "xlln_active_state_file", profile: "xlln_active_profile" },
  gamePaths: xlln.getXLiveLessNessGamePaths,
  storageRoots: config => config?.xlln_storage_roots || [],
  watchRoots: xlln.getXLiveLessNessTitleRoots,
  profileFromPath: (_config, file) => xlln.getXLiveLessNessProfileFromStatePath(file),
  isExpectedStateFile: xlln.isExpectedXLiveLessNessStateFile,
  listStateFiles: xlln.listXLiveLessNessStateFiles,
  listAllStateFiles: xlln.listAllXLiveLessNessStateFiles,
  readSnapshot: xlln.readXLiveLessNessSnapshot,
};
const sourceFor = config => bridge.isConfig(config) ? { ...bridge, watchRoots: bridge.storageRoots } : legacy;
const isLocalGfwlConfig = config => bridge.isConfig(config) || xlln.isXLiveLessNessConfig(config);
const listAllStateFiles = config => sourceFor(config).listAllStateFiles(config);
const gamePaths = config => sourceFor(config).gamePaths(config);
const isExpectedStateFile = (config, file) => sourceFor(config).isExpectedStateFile(config, file);
const readSnapshot = (config, file, previous) => sourceFor(config).readSnapshot(file, previous);

module.exports = { sourceFor, isLocalGfwlConfig, listAllStateFiles, gamePaths, isExpectedStateFile, readSnapshot };
