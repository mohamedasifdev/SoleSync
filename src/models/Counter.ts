import "server-only";
import mongoose, { Schema, type ClientSession, type Model } from "mongoose";

/** Per-shop running numbers (variant item codes, transfer numbers). */
const counterSchema = new Schema({
  key: { type: String, required: true, unique: true },
  value: { type: Number, required: true, default: 0 },
});

type CounterDoc = { key: string; value: number };

export const Counter: Model<CounterDoc> =
  (mongoose.models.Counter as Model<CounterDoc> | undefined) ?? mongoose.model<CounterDoc>("Counter", counterSchema);

/** Reserves `count` numbers atomically and returns the first one. */
export async function nextNumbers(key: string, count = 1, session?: ClientSession) {
  const doc = await Counter.findOneAndUpdate({ key }, { $inc: { value: count } }, { upsert: true, returnDocument: "after", session });
  return doc.value - count + 1;
}
