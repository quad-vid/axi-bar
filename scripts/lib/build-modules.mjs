import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { validateManifest } from '../../core/sdk/validate.ts';

function readManifest(source, id) {
  const path = join(source, id, 'manifest.json');
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }

  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
  const result = validateManifest(value);
  if (!result.ok) throw new Error(`${path}: ${result.errors.join('; ')}`);
  if (result.manifest.id !== id) {
    throw new Error(`${path}: manifest ID "${result.manifest.id}" does not match folder "${id}"`);
  }
  return { manifest: result.manifest, text };
}

function* moduleFiles(source, directory) {
  for (const item of readdirSync(join(source, directory), { withFileTypes: true })) {
    const path = posix.join(directory, item.name);
    if (item.isDirectory()) {
      if (!/^(?:\.?fixtures|__fixtures__|tests?|__tests__|node_modules)$/u.test(item.name)) {
        yield* moduleFiles(source, path);
      }
    } else if (
      item.isFile() &&
      /\.m?[jt]s$/u.test(item.name) &&
      !/\.(?:d|test|spec)\.m?[jt]s$/u.test(item.name)
    ) {
      yield path;
    }
  }
}

/** Font files and their licences: a module's `fonts/` folder ships as is, next to its JavaScript. */
function* fontFiles(source, id) {
  const directory = posix.join(id, 'fonts');
  let items;
  try {
    items = readdirSync(join(source, directory), { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const item of items) {
    if (item.isFile() && /\.(?:woff2?|ttf|otf|txt)$/iu.test(item.name)) {
      yield posix.join(directory, item.name);
    }
  }
}

function outputPath(path) {
  return path.replace(/\.(m?)ts$/u, '.$1js');
}

function rewriteRelativeImports(code, file, sources, outputs, depends) {
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const edits = [];

  function visit(node) {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    }

    if (specifier && !ts.isStringLiteralLike(specifier)) {
      throw new Error(`${file}: dynamic import() needs a string literal`);
    }
    if (specifier && /^\.\.?\//u.test(specifier.text)) {
      const suffixAt = specifier.text.search(/[?#]/u);
      const pathname = suffixAt === -1 ? specifier.text : specifier.text.slice(0, suffixAt);
      const suffix = suffixAt === -1 ? '' : specifier.text.slice(suffixAt);
      const target = posix.join(posix.dirname(file), pathname);
      const candidates = [
        target,
        `${target}.js`,
        `${target}.mjs`,
        posix.join(target, 'index.js'),
        posix.join(target, 'index.mjs'),
      ];
      const resolved = sources.get(target) ?? candidates.find((path) => outputs.has(path));
      if (!resolved) {
        throw new Error(`${file}: relative import "${specifier.text}" has no shipped target`);
      }
      const owner = resolved.split('/')[0];
      if (owner !== file.split('/')[0] && !depends.includes(owner)) {
        throw new Error(
          `${file}: imports "${specifier.text}" from module "${owner}", which is not in depends`,
        );
      }
      const relative = posix.relative(posix.dirname(file), resolved);
      const url = relative.startsWith('../') ? relative : `./${relative}`;
      if (`${url}${suffix}` !== specifier.text) {
        edits.push({
          start: specifier.getStart(ast),
          end: specifier.end,
          text: JSON.stringify(`${url}${suffix}`),
        });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(ast);
  for (const { start, end, text } of edits.reverse()) {
    code = code.slice(0, start) + text + code.slice(end);
  }
  return code;
}

function emitModule(source, input, output, sources, outputs, depends) {
  const result = ts.transpileModule(readFileSync(join(source, input), 'utf8'), {
    fileName: input,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      verbatimModuleSyntax: true,
    },
    reportDiagnostics: true,
  });
  const errors = result.diagnostics.filter(
    ({ category }) => category === ts.DiagnosticCategory.Error,
  );
  if (errors.length) {
    const messages = errors.map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, '\n'),
    );
    throw new Error(`${input}: ${messages.join('\n')}`);
  }
  return rewriteRelativeImports(result.outputText, output, sources, outputs, depends);
}

function replaceOutput(root, files) {
  const output = join(root, 'dist-modules');
  const staging = mkdtempSync(join(root, '.dist-modules-'));
  const next = join(staging, 'next');
  const previous = join(staging, 'previous');
  let keepBackup = false;
  try {
    for (const [file, text] of files) {
      const path = join(next, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }

    // Only move the previous build once the replacement has been fully staged.
    const hadPrevious = lstatSync(output, { throwIfNoEntry: false }) !== undefined;
    if (hadPrevious) renameSync(output, previous);
    try {
      renameSync(next, output);
    } catch (error) {
      if (hadPrevious) {
        try {
          renameSync(previous, output);
        } catch (restoreError) {
          keepBackup = true;
          throw new AggregateError(
            [error, restoreError],
            `Could not restore dist-modules; previous output is at ${previous}`,
            { cause: restoreError },
          );
        }
      }
      throw error;
    }
  } finally {
    if (!keepBackup) rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Folders that stay in the repo as examples/test fixtures but are never built or seeded by deploy
 * (the user installs them by hand).
 */
const DEV_ONLY_MODULES = ['demo-stream'];

export function buildModules(root) {
  const source = join(root, 'modules');
  const ids = readdirSync(source, { withFileTypes: true })
    .filter((item) => item.isDirectory() && !DEV_ONLY_MODULES.includes(item.name))
    .map((item) => item.name)
    .sort();
  const manifests = new Map();
  const sources = new Map();
  const outputs = new Set();

  for (const id of ids) {
    const module = readManifest(source, id);
    if (!module) continue;
    manifests.set(id, module);
    for (const input of moduleFiles(source, id)) {
      const output = outputPath(input);
      if (outputs.has(output)) throw new Error(`${input}: duplicate output ${output}`);
      outputs.add(output);
      sources.set(input, output);
    }
  }

  const files = new Map();
  for (const [id, { manifest, text }] of manifests) {
    for (const entry of [manifest.entry, manifest.panel, manifest.sidebarSection?.entry]) {
      if (entry !== undefined && !outputs.has(posix.join(id, entry))) {
        throw new Error(`${id}/manifest.json: "${entry}" has no shipped JavaScript file`);
      }
    }
    files.set(`${id}/manifest.json`, text);
  }
  for (const [input, output] of sources) {
    const depends = manifests.get(input.split('/')[0]).manifest.depends ?? [];
    files.set(output, emitModule(source, input, output, sources, outputs, depends));
  }
  for (const id of manifests.keys()) {
    for (const font of fontFiles(source, id)) files.set(font, readFileSync(join(source, font)));
  }
  files.set('modules.json', `${JSON.stringify({ modules: [...manifests.keys()] }, null, 2)}\n`);
  replaceOutput(root, files);
}
