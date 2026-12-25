import { Alert } from "familyfi-design-system";
const box = { maxWidth: 560 };
export const Info = () => <div style={box}><Alert tone="info" title="Checking your gateway">This takes a few seconds.</Alert></div>;
export const Success = () => <div style={box}><Alert tone="success" title="Sam's phone is paired">FamilyFi Me can now ask for more time.</Alert></div>;
export const Warning = () => <div style={box}><Alert tone="warning" title="Screen Time is off on Sam's iPhone" action={{ label: "How to turn it on", onPress: () => {} }}>Profiles stay saved and start working when it is on.</Alert></div>;
export const Danger = () => <div style={box}><Alert tone="danger" title="Couldn't load Screen Time" action={{ label: "Try again", onPress: () => {} }}>Your gateway wasn&apos;t changed.</Alert></div>;
