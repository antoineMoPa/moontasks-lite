// Whether this machine is online, as moon's hooks/network.rs: a TCP connection to the agents'
// API that opens. Nothing is sent on it. A hook's run is an agent that needs the network, so
// while offline the hooks wait, and fire once it is back.
import { connect } from "node:net";
const PROBED_HOST = "api.anthropic.com";
const PROBED_PORT = 443;
const PROBE_TIMEOUT_MS = 2000;
const ONLINE_BELIEVED_FOR_MS = 30_000;
const OFFLINE_BELIEVED_FOR_MS = 5_000;
export class NetworkCheck {
    probes;
    last = null;
    constructor(probes) {
        this.probes = probes;
    }
    async isMachineOnline() {
        if (!this.probes)
            return true;
        if (this.last) {
            const believedFor = this.last.online ? ONLINE_BELIEVED_FOR_MS : OFFLINE_BELIEVED_FOR_MS;
            if (Date.now() - this.last.atMs < believedFor)
                return this.last.online;
        }
        const online = await probeInternetReachable();
        this.last = { online, atMs: Date.now() };
        return online;
    }
}
function probeInternetReachable() {
    return new Promise((resolve) => {
        const socket = connect({ host: PROBED_HOST, port: PROBED_PORT });
        const finish = (online) => {
            socket.destroy();
            resolve(online);
        };
        socket.setTimeout(PROBE_TIMEOUT_MS, () => finish(false));
        socket.once("connect", () => finish(true));
        socket.once("error", () => finish(false));
    });
}
