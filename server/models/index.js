// Every collection in one place. Models are created on a connection (not
// globally) so tests can run several apps side by side.
import mongoose from 'mongoose';

const { Schema } = mongoose;
const { Mixed, ObjectId } = Schema.Types;
const BUCKETS = ['0-5', '6-10', '11+'];

const user = new Schema({
  email: { type: String, required: true, unique: true },
  name: { type: String, required: true, maxlength: 40 },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan' },
}, { timestamps: true });

// `state` is the full scorecard after ball `lastSeq`. minimize:false keeps empty
// objects, so what we read back is exactly what we stored.
const match = new Schema({
  _id: String,
  name: { type: String, required: true },
  status: { type: String, enum: ['upcoming', 'live', 'completed'], required: true },
  loop: { type: Boolean, default: false },
  lastSeq: { type: Number, default: 0 },
  game: { type: Number, default: 0 },
  state: { type: Mixed, default: null },
}, { timestamps: true, minimize: false });

const ball = new Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true },
  game: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  ball: Number,
  label: String,
  battingTeam: String,
  batter: { type: String, required: true },
  nonStriker: String,
  bowler: { type: String, required: true },
  runs: { bat: Number, extras: Number, total: Number },
  extraType: { type: String, enum: ['wide', 'noball', 'bye', 'legbye', null], default: null },
  legal: { type: Boolean, required: true },
  freeHit: Boolean,
  wicket: { type: Mixed, default: null },
  shot: { type: String, default: null },
  zone: { type: String, default: null },
  length: String,
  speedKph: Number,
  score: { type: Mixed, required: true },
  overEnd: Mixed,
  inningsEnd: Mixed,
  result: Mixed,
  start: Mixed, // on the first ball of a match: teams, toss, previous result
  commentary: { type: String, required: true },
  commentarySource: { type: String, enum: ['ai', 'template'], required: true },
  ts: { type: String, required: true },
}, { minimize: false, versionKey: false });
ball.index({ matchId: 1, seq: 1 }, { unique: true }); // replay, and no ball can be stored twice
ball.index({ matchId: 1, game: 1, speedKph: -1 });

const prediction = new Schema({
  matchId: { type: String, required: true },
  game: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  bucket: { type: String, enum: BUCKETS, required: true },
  // checking: written but not yet confirmed to be in time (see features/predictions.js)
  status: { type: String, enum: ['checking', 'pending', 'scored', 'void'], default: 'checking' },
  overRuns: { type: Number, default: null },
  points: { type: Number, default: 0 },
}, { timestamps: true });
prediction.index({ matchId: 1, game: 1, innings: 1, over: 1, userId: 1 }, { unique: true }); // one per fan per over
prediction.index({ matchId: 1, userId: 1, createdAt: -1 });

const chatMessage = new Schema({
  matchId: { type: String, required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  text: { type: String, required: true, maxlength: 280 },
  hidden: { type: Boolean, default: false },
}, { timestamps: true });
chatMessage.index({ matchId: 1, createdAt: -1 });

const inningsSummary = new Schema({
  matchId: { type: String, required: true },
  game: { type: Number, required: true },
  innings: { type: Number, required: true },
  team: String,
  headline: String,
  highlights: [String],
  source: String,
}, { timestamps: true, versionKey: false });
inningsSummary.index({ matchId: 1, game: -1, innings: -1 }, { unique: true });

// AI lines keyed by a hash of the ball's facts, so a repeated ball costs nothing.
const commentaryLine = new Schema({ _id: String, line: { type: String, required: true } }, { timestamps: true });
const aiUsage = new Schema({ _id: String, calls: { type: Number, default: 0 }, byPurpose: { type: Mixed, default: {} } });

const pushSubscription = new Schema({
  endpoint: { type: String, required: true, unique: true },
  matchId: { type: String, required: true, index: true },
  subscription: { type: Mixed, required: true },
}, { timestamps: true });

const lease = new Schema({ _id: String, holder: String, expiresAt: Date }); // who is bowling
const setting = new Schema({ _id: String, value: { type: String, required: true } }); // generated secrets

export function defineModels(connection) {
  return {
    User: connection.model('User', user),
    Match: connection.model('Match', match),
    Ball: connection.model('Ball', ball),
    Prediction: connection.model('Prediction', prediction),
    ChatMessage: connection.model('ChatMessage', chatMessage),
    InningsSummary: connection.model('InningsSummary', inningsSummary),
    CommentaryLine: connection.model('CommentaryLine', commentaryLine),
    AiUsage: connection.model('AiUsage', aiUsage),
    PushSubscription: connection.model('PushSubscription', pushSubscription),
    Lease: connection.model('Lease', lease),
    Setting: connection.model('Setting', setting),
  };
}
