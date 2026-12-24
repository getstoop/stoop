// Ship the pinned, self-contained CJS distribution as text to the sandbox.
// The host never executes it or fetches code from a third-party origin.
import engine from "../../../node_modules/three/build/three.cjs?raw";
import license from "../../../node_modules/three/LICENSE?raw";

export default `/*\n${license}\n*/\n${engine}`;
