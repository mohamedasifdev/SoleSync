// Grants or removes the SoleSync super admin role. Run on a trusted machine:
//   npm run platform:role -- someone@example.com super_admin
//   npm run platform:role -- someone@example.com user
// Reads MONGODB_URI from .env.local. There is deliberately no way to do this from the app.
import mongoose from "mongoose";

const [email, role] = process.argv.slice(2);
if (!email || !["super_admin", "user"].includes(role)) {
  console.error("Usage: npm run platform:role -- <email> <super_admin|user>");
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is not set (expected in .env.local).");
  process.exit(1);
}
await mongoose.connect(process.env.MONGODB_URI);
const users = mongoose.connection.db.collection("users");
const result = await users.updateOne({ email: email.trim().toLowerCase() }, { $set: { platformRole: role } });
if (result.matchedCount === 0) console.error(`No account found for ${email}.`);
else console.log(`${email} is now: ${role === "super_admin" ? "super admin" : "regular user"}.`);
await mongoose.connection.db.collection("auditlogs").insertOne({
  shopId: null, actorId: null, action: "user.platform_role_changed", targetType: "user", targetId: email, targetLabel: email, details: { role, via: "cli" }, createdAt: new Date(),
});
await mongoose.disconnect();
