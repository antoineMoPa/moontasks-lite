// gpg: encrypts and decrypts the files a tab keeps encrypted, with a passphrase, by running the
// `gpg` the person installed (moon's crates/moon_core/src/gpg.rs).
//
// Symmetric only: the passphrase is the key. It is the first line gpg reads on its standard
// input and the file is the rest, so neither is ever on a command line or on disk. gpg-agent
// keeps no copy (--no-symkey-cache): a wrong passphrase typed after a right one must fail.
import { spawn } from "node:child_process";
import { UserError } from "../store/board_file.js";
const GPG_PASSPHRASE_ARGS = [
    "--batch",
    "--quiet",
    "--yes",
    "--no-symkey-cache",
    "--pinentry-mode",
    "loopback",
    "--passphrase-fd",
    "0",
];
/** The text of an encrypted file, from its bytes on disk (binary or armored). */
export async function decryptWithPassphrase(encrypted, passphrase) {
    const plain = await runGpgWithPassphrase(["--decrypt"], passphrase, encrypted);
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(plain);
    }
    catch {
        throw new UserError("the decrypted file is not text");
    }
    finally {
        plain.fill(0);
    }
}
/** `text` encrypted with `passphrase` alone, as the bytes of a `.gpg` file. */
export async function encryptWithPassphrase(text, passphrase) {
    return runGpgWithPassphrase(["--symmetric", "--output", "-"], passphrase, Buffer.from(text, "utf8"));
}
function runGpgWithPassphrase(args, passphrase, input) {
    if (!passphrase)
        return Promise.reject(new UserError("the passphrase is empty"));
    // gpg reads the passphrase up to the first line break; the rest would be read as the file.
    if (/[\r\n]/.test(passphrase))
        return Promise.reject(new UserError("a passphrase cannot have a line break in it"));
    return new Promise((resolve, reject) => {
        const child = spawn("gpg", [...GPG_PASSPHRASE_ARGS, ...args], { stdio: ["pipe", "pipe", "pipe"] });
        const out = [];
        const err = [];
        child.stdout.on("data", (chunk) => out.push(chunk));
        child.stderr.on("data", (chunk) => err.push(chunk));
        child.on("error", (error) => reject(new UserError(`could not run gpg - is it installed? (${error.message})`)));
        child.on("close", (code) => {
            const plain = Buffer.concat(out);
            for (const chunk of out)
                chunk.fill(0);
            if (code === 0)
                return resolve(plain);
            plain.fill(0);
            // gpg starts each of its lines with `gpg:`, which says who is talking already.
            const said = Buffer.concat(err).toString("utf8").trim();
            reject(new UserError(said || `gpg failed with exit code ${code}`));
        });
        // A gpg that stopped reading (a wrong passphrase) breaks the pipe; its exit says why.
        child.stdin.on("error", () => undefined);
        const fed = Buffer.concat([Buffer.from(`${passphrase}\n`, "utf8"), input]);
        child.stdin.end(fed, () => fed.fill(0));
    });
}
