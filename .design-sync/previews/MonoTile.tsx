import { MonoTile } from "familyfi-design-system";
const row = { display: "flex", gap: 14, alignItems: "center" };
export const Sizes = () => (
  <div style={row}>
    <MonoTile monogram="S" source="user" size="detail" />
    <MonoTile monogram="S" source="user" size="list" />
    <MonoTile monogram="TV" source="seed" size="detail" />
    <MonoTile monogram="TV" source="seed" size="list" />
  </div>
);
