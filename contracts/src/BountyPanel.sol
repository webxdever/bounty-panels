// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title BountyPanel — the governance dashboard of one on-chain bounty
/// @notice Tracks applications, curator decisions and milestone payouts for one bounty (e.g. a Kusama
///         multi-asset bounty). It never holds funds: payouts happen on the bounty's chain, signed by the
///         bounty's curator multisig, and are recorded here by reference.
///
/// @dev The bounty decides who the curators are, on its own chain: its curator multisig publishes the roster
///      (this panel + the curators' app accounts) in a BountyDirectory contract there, and every app reads it.
///      This contract can't read the bounty's chain, so it keeps a *copy* of that roster (setPanel), which the
///      apps compare with the directory and flag when they differ. The copy is written by `controller` (the
///      curators' multisig: same signatories + threshold give the same AccountId32 on every chain) or by
///      `relay`, a stand-in for the bridge: when the curators' multisig changed on the bounty's chain and the old
///      one can't hand over, the relay copies the new roster and controller. Once panels can live on Polkadot
///      Hub, the relay becomes the bridged origin of the bounty's curator and the copy step goes away.
///      `controllerAccount` / `relayAccount` are AccountId32s; `controller` / `relay` their pallet-revive H160s
///      (keccak256(accountId)[12:]).
///
///      The panel itself votes on observers, its voting rules, polls and every application:
///        • StartReview     Applied → UnderReview
///        • SendQuestions   a bundle of questions (encrypted document on Bulletin) goes to the applicant
///        • Decision        UnderReview/Applied → Voting → Accepted | Rejected
///        • MilestoneReview Submitted → Approved | ChangesRequested
///        • AddObserver / RemoveObserver / SetParams
///        • Poll            a panel-only question with up to MAX_OPTIONS options (sealed to the panel); no effect
///      AddCurator / RemoveCurator stay in the enum for stable indices but can no longer be proposed.
///
///      Voting follows CoReVo (github.com/brenzi/corevo, as in corevo_sc): the outcome stays private.
///        1. The opener draws a random commonSalt and seals it to each curator's and observer's
///           X25519 key (saltBoxes). The commonSalt never appears on chain.
///        2. Commit: keccak256(abi.encodePacked(uint8 vote, oneTimeSalt, commonSalt, voter, ballotId)).
///           Re-committing before the deadline replaces the vote.
///        3. Reveal: only the oneTimeSalt is published. Panel members holding the commonSalt brute-force
///           the options per voter (3, or a poll's option count) and tally locally; outsiders learn nothing.
///        4. Attest: each curator submits the outcome their client computed (with the ballot's passBps /
///           quorumBps snapshot). The decision is enacted once more than half of the eligible curators
///           attest the same outcome, or, after the attest window, by the larger side (ties fail).
///      Trust: a colluding majority could misreport, but it could equally vote that way; any curator can
///      prove a misreport off chain by disclosing the commonSalt.
///
///      Event logs are not readable through the host, so all history lives in storage behind views.
contract BountyPanel {
    // ───────────────────────────── types ─────────────────────────────

    enum Stage { None, Applied, UnderReview, Clarification, Voting, Accepted, Rejected, Withdrawn, Completed }
    enum MStatus { Pending, Submitted, Approved, ChangesRequested, Paid }
    enum Kind {
        StartReview, SendQuestions, Decision, MilestoneReview,
        AddCurator, RemoveCurator, AddObserver, RemoveObserver, SetParams, Poll
    }
    enum Phase { Commit, Reveal, Attest, Done }
    enum Action {
        Submitted, ReviewStarted, QuestionsSent, Answered, VotingOpened, Accepted, Rejected, Withdrawn,
        MilestoneSubmitted, MilestoneApproved, MilestoneChangesRequested, MilestonePaid, Completed, VoteCancelled
    }

    /// @notice Governable voting parameters. Changed only by a passed SetParams ballot.
    struct Params {
        uint16 passBps;       // share of Yes among Yes+No needed to pass (5001 = simple majority)
        uint16 quorumBps;     // share of eligible curators that must reveal (abstain counts)
        uint32 commitWindow;  // seconds
        uint32 revealWindow;  // seconds (also the length of the attest window)
    }

    struct Application {
        address applicant;
        Stage stage;
        uint64 createdAt;
        uint64 updatedAt;
        uint128 amount;        // requested, whole USD
        uint32 openBallot;     // the application's open ballot, 0 = none
        uint32 decisionBallot; // the accept/reject ballot, 0 = not yet
        uint8 milestoneCount;
        uint8 milestonesPaid;
        string title;
        string category;
        string summary;
        string body;           // public JSON: problem, approach, deliverables, links
        bytes privateBox;      // encrypted envelope for the panel + applicant: name, contact, team
    }

    struct AppSummary {
        uint32 id;
        Stage stage;
        uint64 createdAt;
        uint64 updatedAt;
        uint128 amount;
        uint32 openBallot;
        uint32 decisionBallot;
        uint8 milestoneCount;
        uint8 milestonesPaid;
        string title;
        string category;
        string summary;
    }

    struct Milestone {
        uint64 due;
        uint128 amount;
        MStatus status;
        uint16 round;
        uint64 updatedAt;
        string title;
        string deliverable;
        string paymentRef;
    }

    struct HistoryEntry {
        Action action;
        uint8 milestone;
        uint64 at;
    }

    /// @notice A Q&A thread entry: a Bulletin CID of an encrypted document. Panel entries are
    ///         question bundles the curators voted to send; they carry no author.
    struct Message {
        bool fromPanel;
        uint64 at;
        string cid;
    }

    /// @notice An encrypted note only the panel can read (e.g. a draft question). No author is stored.
    struct Note {
        uint64 at;
        bytes box;
    }

    struct Ballot {
        Kind kind;
        uint32 appId;
        uint8 milestone;
        address target;
        Params newParams;
        string cid;          // SendQuestions: the question bundle
        string reason;       // the proposer's plain-language reason (required for panel and rule changes)
        uint64 openedAt;
        uint64 commitEnd;
        uint64 revealEnd;    // soft: reveals stay open until the ballot is done
        uint64 attestEnd;
        uint16 eligible;
        uint16 commits;
        uint16 reveals;
        uint16 attestYes;
        uint16 attestNo;
        uint16 passBps;      // snapshot at open
        uint16 quorumBps;    // snapshot at open
        bool finalized;
        bool passed;
        bool cancelled;
    }

    /// @notice Which on-chain bounty this panel governs (informational; clients verify it on that chain).
    struct BountyRef {
        string network;   // "kusama" | "polkadot"
        string pallet;    // "multiAssetBounties" | "bounties"
        uint32 bountyId;
        string name;      // display name, e.g. "Cypherpunk Vision Fund"
    }

    struct SeatRequest {
        address who;
        uint64 at;
        string note;      // who they are / which signatory key they hold
    }

    // ───────────────────────────── constants ─────────────────────────────

    uint32 public constant MIN_WINDOW = 5 minutes;
    uint32 public constant MAX_WINDOW = 30 days;
    uint256 public constant MAX_TITLE = 120;
    uint256 public constant MAX_SUMMARY = 600;
    uint256 public constant MAX_BODY = 8000;
    uint256 public constant MAX_BOX = 4096;
    uint256 public constant MAX_CID = 100;
    uint256 public constant MAX_MILESTONES = 12;
    uint256 public constant MAX_PANEL = 50;

    // ───────────────────────────── state ─────────────────────────────

    Params public params;
    BountyRef private _ref;
    /// @notice AccountId32 of the controller (the curator multisig, or the account derived for it).
    bytes32 public controllerAccount;
    /// @notice The controller's H160 as pallet-revive sees it: keccak256(controllerAccount)[12:].
    address public controller;
    /// @notice Bumped by every setPanel; a setPanel must name the next epoch (no replays, no reordering).
    uint32 public panelEpoch;
    SeatRequest[] private _seatRequests;
    uint32[] private _openBallots;
    mapping(uint256 => uint256) private _openIndex; // ballotId → index+1 in _openBallots

    // ── the devnet copy workaround: the bridge stand-in ──
    /// @notice Besides the controller, this account may copy the bounty's roster here (setPanel), e.g. after the
    ///         bounty's chain replaced the curators' multisig and the old one can't hand over. Zero = none.
    bytes32 public relayAccount;
    address public relay;

    // ── polls ──
    uint8 public constant MAX_OPTIONS = 10;
    mapping(uint256 => bytes) private _pollBody; // Poll ballot → question + options, sealed to the panel

    // ── notice board ──
    struct Notice { address author; uint64 at; bool retracted; string title; string body; string cid; }
    Notice[] private _notices;
    // History re-sharing: a panel member who can read an old record wraps its content key to a newcomer.
    // ref identifies the record (keccak256 of the envelope ciphertext, or of "ballot"‖id for a ballot's salt).
    mapping(address => bytes32[]) private _grantRefs;
    mapping(address => bytes[]) private _grantBoxes;

    mapping(address => bool) public isCurator;
    address[] private _curators;
    mapping(address => bool) public isObserver;
    address[] private _observers;

    /// @notice X25519 public key each participant publishes so others can encrypt to them.
    mapping(address => bytes32) public encKey;

    Application[] private _apps; // index 0 placeholder: ids start at 1
    mapping(uint256 => Milestone[]) private _milestones;
    mapping(uint256 => HistoryEntry[]) private _history;
    mapping(uint256 => Message[]) private _messages;
    mapping(uint256 => Note[]) private _notes;
    mapping(address => uint32[]) private _appsOf;

    Ballot[] private _ballots; // index 0 placeholder
    mapping(uint256 => address[]) private _voters;   // curator snapshot at open
    mapping(uint256 => address[]) private _readers;  // observer snapshot at open
    mapping(uint256 => bytes[]) private _saltBoxes;  // voters then readers, same order
    mapping(uint256 => mapping(address => bool)) public isVoter;
    mapping(uint256 => mapping(address => bytes32)) public commitOf;
    mapping(uint256 => mapping(address => bytes32)) public saltOf;   // revealed oneTimeSalt
    mapping(uint256 => mapping(address => uint8)) public attestOf;   // 0 none, 1 passed, 2 failed
    mapping(address => uint32) public missedReveals;

    // ───────────────────────────── events (for indexers; the app reads views) ─────────────────────────────

    event ApplicationSubmitted(uint32 indexed id, address indexed applicant);
    event StageChanged(uint32 indexed id, Stage stage);
    event BallotOpened(uint32 indexed ballotId, Kind kind, uint32 appId);
    event BallotFinalized(uint32 indexed ballotId, bool passed);
    event ParamsChanged(Params p);
    event RoleChanged(address indexed who, bool curator, bool observer);
    event PanelSet(uint32 epoch, uint256 curators, bytes32 controllerAccount);
    event ControllerChanged(bytes32 account, address controller);
    event SeatRequested(address indexed who);
    event Granted(address indexed to, uint256 count);
    event RelayChanged(bytes32 account, address relay);
    event PanelMessage(uint32 indexed id);
    event NoticePosted(uint256 indexed id, address indexed author);
    event NoticeRetracted(uint256 indexed id);

    // ───────────────────────────── errors ─────────────────────────────

    error NotCurator();
    error NotPanel();
    error NotApplicant();
    error NotController();
    error BadEpoch(uint32 expected);
    error BadStage(Stage current);
    error BadInput(string what);
    error BadMilestone();
    error BadMilestoneStatus(MStatus current);
    error UnknownApplication();
    error UnknownBallot();
    error BallotPending(uint32 ballotId);
    error MissingEncKey(address who);
    error NotEligible();
    error WrongPhase(Phase current);
    error AlreadyRevealed();
    error NotCommitted();
    error AlreadyAttested();
    error BallotStillOpen();
    error LastCurator();

    // ───────────────────────────── setup ─────────────────────────────

    constructor(bytes32 controllerAccount_, bytes32 relayAccount_, Params memory initial, BountyRef memory ref) {
        _validate(initial);
        if (relayAccount_ != bytes32(0)) { relayAccount = relayAccount_; relay = h160Of(relayAccount_); }
        if (controllerAccount_ == bytes32(0)) revert BadInput("controller");
        if (bytes(ref.name).length > MAX_TITLE || bytes(ref.network).length > 32 || bytes(ref.pallet).length > 32) revert BadInput("ref");
        params = initial;
        _ref = ref;
        _setController(controllerAccount_);
        _apps.push();
        _ballots.push();
    }

    modifier onlyCurator() {
        if (!isCurator[msg.sender]) revert NotCurator();
        _;
    }

    modifier onlyController() {
        if (msg.sender != controller) revert NotController();
        _;
    }

    modifier onlyControllerOrRelay() {
        if (msg.sender != controller && (relay == address(0) || msg.sender != relay)) revert NotController();
        _;
    }

    /// @notice The relay hands its role on (e.g. to the bridged origin once it exists), or drops it (zero).
    function setRelay(bytes32 account) external {
        if (relay == address(0) || msg.sender != relay) revert NotController();
        relayAccount = account;
        relay = account == bytes32(0) ? address(0) : h160Of(account);
        emit RelayChanged(account, relay);
    }

    // ───────────────────────────── notice board ─────────────────────────────

    /// @notice Curators post public notices: transparency reports, calls for proposals, scope changes.
    ///         `cid` optionally points at an attachment on Bulletin.
    function postNotice(string calldata title, string calldata body, string calldata cid) external onlyCurator returns (uint256 id) {
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE) revert BadInput("title");
        if (bytes(body).length > MAX_BODY) revert BadInput("body");
        if (bytes(cid).length > MAX_CID) revert BadInput("cid");
        id = _notices.length;
        _notices.push(Notice({ author: msg.sender, at: uint64(block.timestamp), retracted: false, title: title, body: body, cid: cid }));
        emit NoticePosted(id, msg.sender);
    }

    /// @notice The author (or the controller) marks a notice retracted. It stays on record, marked as such.
    function retractNotice(uint256 id) external {
        if (id >= _notices.length) revert BadInput("notice");
        Notice storage n = _notices[id];
        if (msg.sender != n.author && msg.sender != controller) revert NotCurator();
        n.retracted = true;
        emit NoticeRetracted(id);
    }

    function noticeCount() external view returns (uint256) { return _notices.length; }
    function getNotice(uint256 id) external view returns (Notice memory) {
        if (id >= _notices.length) revert BadInput("notice");
        return _notices[id];
    }

    /// @notice pallet-revive's H160 for a substrate AccountId32: the last 20 bytes of its keccak256.
    function h160Of(bytes32 accountId) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(accountId)))));
    }

    // ───────────────────────────── controller (the curator multisig) ─────────────────────────────

    /// @notice Copy the bounty's roster here: replace the whole curator set (and optionally the controller) in one
    ///         call. `epoch` must be panelEpoch + 1. Open ballots are cancelled: their voter snapshot is stale.
    function setPanel(uint32 epoch, address[] calldata curators_, bytes32 newControllerAccount) external onlyControllerOrRelay {
        if (epoch != panelEpoch + 1) revert BadEpoch(panelEpoch + 1);
        if (curators_.length == 0 || curators_.length > MAX_PANEL) revert BadInput("curators");
        panelEpoch = epoch;
        _cancelOpenBallots();
        while (_curators.length > 0) _removeCurator(_curators[_curators.length - 1]);
        for (uint256 i; i < curators_.length; ++i) {
            _addCurator(curators_[i]);
            _dropSeatRequest(curators_[i]);
        }
        if (newControllerAccount != bytes32(0)) _setController(newControllerAccount);
        emit PanelSet(epoch, curators_.length, controllerAccount);
    }

    /// @notice Controller override for read-only observers (the panel also manages them by ballot).
    function setObserver(address who, bool on) external onlyController {
        if (on) _addObserver(who); else _removeObserver(who);
        _dropSeatRequest(who);
    }

    /// @notice Controller override for the voting rules (the panel also changes them by ballot).
    function setParams(Params calldata p) external onlyController {
        _validate(p);
        params = p;
        emit ParamsChanged(p);
    }

    // ───────────────────────────── seat requests ─────────────────────────────

    /// @notice Ask the controller for a seat (a new signatory linking their app account, or a would-be observer).
    function requestSeat(string calldata note) external {
        if (isCurator[msg.sender]) revert BadInput("already a curator");
        if (bytes(note).length > MAX_SUMMARY) revert BadInput("note");
        _dropSeatRequest(msg.sender);
        if (_seatRequests.length >= MAX_PANEL * 2) revert BadInput("too many requests");
        _seatRequests.push(SeatRequest({ who: msg.sender, at: uint64(block.timestamp), note: note }));
        emit SeatRequested(msg.sender);
    }

    function cancelSeatRequest() external { _dropSeatRequest(msg.sender); }

    function seatRequests() external view returns (SeatRequest[] memory) { return _seatRequests; }

    // ───────────────────────────── history re-sharing ─────────────────────────────

    /// @notice Give a current panel member access to records sealed before they joined: each box is the
    ///         record's content key sealed to their encryption key. Anyone on the panel may add grants.
    function addGrants(address to, bytes32[] calldata refs, bytes[] calldata boxes) external {
        if (!isCurator[msg.sender] && !isObserver[msg.sender]) revert NotPanel();
        if (!isCurator[to] && !isObserver[to]) revert BadInput("not on the panel");
        if (refs.length != boxes.length || refs.length == 0 || refs.length > 200) revert BadInput("grants");
        for (uint256 i; i < refs.length; ++i) {
            if (boxes[i].length > 256) revert BadInput("box");
            _grantRefs[to].push(refs[i]);
            _grantBoxes[to].push(boxes[i]);
        }
        emit Granted(to, refs.length);
    }

    function grantsOf(address who) external view returns (bytes32[] memory refs, bytes[] memory boxes) {
        return (_grantRefs[who], _grantBoxes[who]);
    }
    function bountyRef() external view returns (BountyRef memory) { return _ref; }
    function openBallots() external view returns (uint32[] memory) { return _openBallots; }

    function registerEncKey(bytes32 pubkey) external {
        if (pubkey == bytes32(0)) revert BadInput("key");
        encKey[msg.sender] = pubkey;
    }

    // ───────────────────────────── applicant actions ─────────────────────────────

    struct MilestoneInput {
        string title;
        uint64 due;
        uint128 amount;
    }

    function submitApplication(
        string calldata title,
        string calldata category,
        string calldata summary,
        string calldata body,
        bytes calldata privateBox,
        uint128 amount,
        MilestoneInput[] calldata milestones
    ) external returns (uint32 id) {
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE) revert BadInput("title");
        if (bytes(category).length > 60) revert BadInput("category");
        if (bytes(summary).length > MAX_SUMMARY) revert BadInput("summary");
        if (bytes(body).length > MAX_BODY) revert BadInput("body");
        if (privateBox.length > MAX_BOX) revert BadInput("privateBox");
        if (milestones.length == 0 || milestones.length > MAX_MILESTONES) revert BadInput("milestones");

        id = uint32(_apps.length);
        Application storage a = _apps.push();
        a.applicant = msg.sender;
        a.stage = Stage.Applied;
        a.createdAt = uint64(block.timestamp);
        a.updatedAt = uint64(block.timestamp);
        a.amount = amount;
        a.title = title;
        a.category = category;
        a.summary = summary;
        a.body = body;
        a.privateBox = privateBox;
        a.milestoneCount = uint8(milestones.length);

        uint256 total;
        for (uint256 i; i < milestones.length; ++i) {
            uint256 tl = bytes(milestones[i].title).length;
            if (tl == 0 || tl > MAX_TITLE) revert BadInput("milestone title");
            Milestone storage m = _milestones[id].push();
            m.title = milestones[i].title;
            m.due = milestones[i].due;
            m.amount = milestones[i].amount;
            m.updatedAt = uint64(block.timestamp);
            total += milestones[i].amount;
        }
        if (total != amount) revert BadInput("milestone amounts must add up to the total");

        _appsOf[msg.sender].push(id);
        _log(id, Action.Submitted, 0);
        emit ApplicationSubmitted(id, msg.sender);
    }

    /// @notice The applicant answers the questions (encrypted document on Bulletin); the application
    ///         goes back to the curators for review.
    function answerQuestions(uint32 id, string calldata cid) external {
        Application storage a = _app(id);
        if (msg.sender != a.applicant) revert NotApplicant();
        if (a.stage != Stage.Clarification) revert BadStage(a.stage);
        _pushMessage(id, false, cid);
        _setStage(id, a, Stage.UnderReview, Action.Answered);
    }

    /// @notice The applicant writes to the panel at any time (an encrypted document on Bulletin, sealed to the
    ///         panel): a question, an update, a correction. The stage doesn't change.
    function messagePanel(uint32 id, string calldata cid) external {
        Application storage a = _app(id);
        if (msg.sender != a.applicant) revert NotApplicant();
        if (bytes(cid).length == 0 || bytes(cid).length > MAX_CID) revert BadInput("cid");
        _pushMessage(id, false, cid);
        emit PanelMessage(id);
    }

    function withdraw(uint32 id) external {
        Application storage a = _app(id);
        if (msg.sender != a.applicant) revert NotApplicant();
        Stage s = a.stage;
        if (s != Stage.Applied && s != Stage.UnderReview && s != Stage.Clarification && s != Stage.Voting) {
            revert BadStage(s);
        }
        if (a.openBallot != 0) {
            Ballot storage b = _ballots[a.openBallot];
            b.cancelled = true;
            b.finalized = true;
            _closeOpen(a.openBallot);
            a.openBallot = 0;
        }
        _setStage(id, a, Stage.Withdrawn, Action.Withdrawn);
    }

    function submitMilestone(uint32 id, uint8 index, string calldata deliverable) external {
        Application storage a = _app(id);
        if (msg.sender != a.applicant) revert NotApplicant();
        if (a.stage != Stage.Accepted) revert BadStage(a.stage);
        Milestone storage m = _milestone(id, index);
        if (m.status != MStatus.Pending && m.status != MStatus.ChangesRequested) revert BadMilestoneStatus(m.status);
        if (bytes(deliverable).length == 0 || bytes(deliverable).length > MAX_SUMMARY) revert BadInput("deliverable");
        m.deliverable = deliverable;
        m.status = MStatus.Submitted;
        m.round += 1;
        m.updatedAt = uint64(block.timestamp);
        _log(id, Action.MilestoneSubmitted, index);
    }

    // ───────────────────────────── panel actions ─────────────────────────────

    /// @notice An encrypted panel-only note on an application, e.g. a draft question to bundle later.
    function addNote(uint32 id, bytes calldata box) external {
        if (!isCurator[msg.sender] && !isObserver[msg.sender]) revert NotPanel();
        _app(id);
        if (box.length == 0 || box.length > MAX_BOX) revert BadInput("note");
        _notes[id].push(Note({ at: uint64(block.timestamp), box: box }));
    }

    /// @notice Record that the multisig paid an approved milestone. `ref` is the payout tx or a note.
    function markMilestonePaid(uint32 id, uint8 index, string calldata ref) external onlyCurator {
        Application storage a = _app(id);
        Milestone storage m = _milestone(id, index);
        if (m.status != MStatus.Approved) revert BadMilestoneStatus(m.status);
        if (bytes(ref).length > 200) revert BadInput("ref");
        m.status = MStatus.Paid;
        m.paymentRef = ref;
        m.updatedAt = uint64(block.timestamp);
        a.milestonesPaid += 1;
        _log(id, Action.MilestonePaid, index);
        if (a.milestonesPaid == a.milestoneCount) _setStage(id, a, Stage.Completed, Action.Completed);
    }

    // ───────────────────────────── opening ballots ─────────────────────────────

    /// @param saltBoxes the ballot's commonSalt sealed to each curator, then each observer, in the order
    ///        of curators() then observers() at the time of the call.
    function proposeStartReview(uint32 id, string calldata reason, bytes[] calldata saltBoxes) external onlyCurator returns (uint32 b) {
        Application storage a = _appForBallot(id);
        if (a.stage != Stage.Applied) revert BadStage(a.stage);
        b = _open(Kind.StartReview, id, 0, address(0), params, "", saltBoxes);
        _setReason(b, reason, false);
        a.openBallot = b;
    }

    function proposeQuestions(uint32 id, string calldata cid, string calldata reason, bytes[] calldata saltBoxes)
        external onlyCurator returns (uint32 b)
    {
        Application storage a = _appForBallot(id);
        if (a.stage != Stage.Applied && a.stage != Stage.UnderReview) revert BadStage(a.stage);
        if (bytes(cid).length == 0 || bytes(cid).length > MAX_CID) revert BadInput("cid");
        b = _open(Kind.SendQuestions, id, 0, address(0), params, cid, saltBoxes);
        _setReason(b, reason, false);
        a.openBallot = b;
    }

    function proposeDecision(uint32 id, string calldata reason, bytes[] calldata saltBoxes) external onlyCurator returns (uint32 b) {
        Application storage a = _appForBallot(id);
        if (a.stage != Stage.Applied && a.stage != Stage.UnderReview) revert BadStage(a.stage);
        b = _open(Kind.Decision, id, 0, address(0), params, "", saltBoxes);
        _setReason(b, reason, false);
        a.openBallot = b;
        a.decisionBallot = b;
        _setStage(id, a, Stage.Voting, Action.VotingOpened);
    }

    function proposeMilestoneReview(uint32 id, uint8 index, string calldata reason, bytes[] calldata saltBoxes)
        external onlyCurator returns (uint32 b)
    {
        Application storage a = _appForBallot(id);
        if (a.stage != Stage.Accepted) revert BadStage(a.stage);
        Milestone storage m = _milestone(id, index);
        if (m.status != MStatus.Submitted) revert BadMilestoneStatus(m.status);
        b = _open(Kind.MilestoneReview, id, index, address(0), params, "", saltBoxes);
        _setReason(b, reason, false);
        a.openBallot = b;
    }

    function proposeRole(Kind kind, address who, string calldata reason, bytes[] calldata saltBoxes) external onlyCurator returns (uint32 b) {
        if (kind == Kind.AddCurator || kind == Kind.RemoveCurator) {
            revert BadInput("curators are set by the controller (setPanel)");
        } else if (kind == Kind.AddObserver) {
            if (who == address(0) || isObserver[who]) revert BadInput("already an observer");
            if (_observers.length >= MAX_PANEL) revert BadInput("panel full");
        } else if (kind == Kind.RemoveObserver) {
            if (!isObserver[who]) revert BadInput("not an observer");
        } else {
            revert BadInput("kind");
        }
        b = _open(kind, 0, 0, who, params, "", saltBoxes);
        _setReason(b, reason, true);
    }

    function proposeParams(Params calldata p, string calldata reason, bytes[] calldata saltBoxes) external onlyCurator returns (uint32 b) {
        _validate(p);
        b = _open(Kind.SetParams, 0, 0, address(0), p, "", saltBoxes);
        _setReason(b, reason, true);
    }

    /// @notice A panel-only poll (e.g. "when do we meet?"): `body` is the question and options sealed to the panel,
    ///         votes are option numbers 1..options. It changes nothing; it closes once the votes are opened.
    function proposePoll(bytes calldata body, uint8 options, bytes[] calldata saltBoxes) external onlyCurator returns (uint32 b) {
        if (options < 2 || options > MAX_OPTIONS) revert BadInput("options");
        if (body.length == 0 || body.length > MAX_BOX) revert BadInput("poll");
        b = _open(Kind.Poll, 0, options, address(0), params, "", saltBoxes);
        _pollBody[b] = body;
    }

    function pollBody(uint32 ballotId) external view returns (bytes memory) { return _pollBody[ballotId]; }

    // ───────────────────────────── voting ─────────────────────────────

    function phaseOf(uint32 ballotId) public view returns (Phase) {
        Ballot storage b = _ballot(ballotId);
        if (b.finalized) return Phase.Done;
        bool allCommitted = b.commits == b.eligible;
        if (block.timestamp <= b.commitEnd && !allCommitted) return Phase.Commit;
        bool allRevealed = b.reveals == b.commits;
        if (block.timestamp <= b.revealEnd && !allRevealed) return Phase.Reveal;
        return Phase.Attest;
    }

    /// @notice Commit or replace a vote. hash = keccak256(abi.encodePacked(uint8 vote, oneTimeSalt,
    ///         commonSalt, voter, ballotId)) with vote 1 = Yes, 2 = No, 3 = Abstain.
    function commitVote(uint32 ballotId, bytes32 hash) external {
        Phase p = phaseOf(ballotId);
        if (p != Phase.Commit) revert WrongPhase(p);
        if (!isVoter[ballotId][msg.sender]) revert NotEligible();
        if (hash == bytes32(0)) revert BadInput("hash");
        Ballot storage b = _ballots[ballotId];
        if (commitOf[ballotId][msg.sender] == bytes32(0)) b.commits += 1;
        commitOf[ballotId][msg.sender] = hash;
    }

    /// @notice Publish only the oneTimeSalt. Allowed after the commit phase until the ballot is done
    ///         (the reveal deadline is soft, as in CoReVo).
    function revealSalt(uint32 ballotId, bytes32 oneTimeSalt) external {
        Phase p = phaseOf(ballotId);
        if (p != Phase.Reveal && p != Phase.Attest) revert WrongPhase(p);
        if (commitOf[ballotId][msg.sender] == bytes32(0)) revert NotCommitted();
        if (saltOf[ballotId][msg.sender] != bytes32(0)) revert AlreadyRevealed();
        if (oneTimeSalt == bytes32(0)) revert BadInput("salt");
        saltOf[ballotId][msg.sender] = oneTimeSalt;
        _ballots[ballotId].reveals += 1;
    }

    /// @notice Attest the outcome your client tallied. Enacts as soon as a majority of the eligible
    ///         curators agree.
    function attestOutcome(uint32 ballotId, bool passed) external {
        Phase p = phaseOf(ballotId);
        if (p != Phase.Attest) revert WrongPhase(p);
        if (_ballots[ballotId].kind == Kind.Poll) revert BadInput("polls are not attested");
        if (!isVoter[ballotId][msg.sender]) revert NotEligible();
        if (attestOf[ballotId][msg.sender] != 0) revert AlreadyAttested();
        Ballot storage b = _ballots[ballotId];
        if (b.attestEnd == 0) b.attestEnd = _attestStart(b) + params.revealWindow;
        attestOf[ballotId][msg.sender] = passed ? 1 : 2;
        if (passed) b.attestYes += 1; else b.attestNo += 1;
        if (uint256(b.attestYes) * 2 > b.eligible) _finalize(ballotId, b, true);
        else if (uint256(b.attestNo) * 2 > b.eligible) _finalize(ballotId, b, false);
    }

    /// @notice After the attest window, close the ballot by the larger side (ties and silence fail).
    ///         A ballot nobody committed to can be closed (as failed) once the reveal deadline passes.
    function finalize(uint32 ballotId) external {
        Phase p = phaseOf(ballotId);
        if (p != Phase.Attest) revert WrongPhase(p);
        Ballot storage b = _ballots[ballotId];
        if (b.kind == Kind.Poll) { _finalize(ballotId, b, false); return; } // a poll has no outcome to attest
        if (b.commits != 0) {
            uint64 end = b.attestEnd != 0 ? b.attestEnd : _attestStart(b) + params.revealWindow;
            if (block.timestamp <= end) revert BallotStillOpen();
        }
        _finalize(ballotId, b, b.attestYes > b.attestNo);
    }

    // ───────────────────────────── views ─────────────────────────────

    function getParams() external view returns (Params memory) { return params; }
    function curators() external view returns (address[] memory) { return _curators; }
    function observers() external view returns (address[] memory) { return _observers; }
    function applicationCount() external view returns (uint32) { return uint32(_apps.length - 1); }
    function ballotCount() external view returns (uint32) { return uint32(_ballots.length - 1); }
    function applicationsOf(address who) external view returns (uint32[] memory) { return _appsOf[who]; }

    function getApplication(uint32 id) external view returns (Application memory) {
        if (id == 0 || id >= _apps.length) revert UnknownApplication();
        return _apps[id];
    }

    function listApplications(uint32 from, uint32 count) external view returns (AppSummary[] memory out) {
        uint256 n = _apps.length;
        if (from == 0) from = 1;
        if (from >= n) return new AppSummary[](0);
        uint256 end = uint256(from) + count;
        if (end > n) end = n;
        out = new AppSummary[](end - from);
        for (uint256 i = from; i < end; ++i) {
            Application storage a = _apps[i];
            out[i - from] = AppSummary({
                id: uint32(i), stage: a.stage, createdAt: a.createdAt, updatedAt: a.updatedAt, amount: a.amount,
                openBallot: a.openBallot, decisionBallot: a.decisionBallot, milestoneCount: a.milestoneCount,
                milestonesPaid: a.milestonesPaid, title: a.title, category: a.category, summary: a.summary
            });
        }
    }

    function getMilestones(uint32 id) external view returns (Milestone[] memory) { return _milestones[id]; }
    function getHistory(uint32 id) external view returns (HistoryEntry[] memory) { return _history[id]; }
    function getMessages(uint32 id) external view returns (Message[] memory) { return _messages[id]; }
    function getNotes(uint32 id) external view returns (Note[] memory) { return _notes[id]; }

    function getBallot(uint32 ballotId) external view returns (Ballot memory) {
        return _ballot(ballotId);
    }

    function listBallots(uint32 from, uint32 count) external view returns (Ballot[] memory out) {
        uint256 n = _ballots.length;
        if (from == 0) from = 1;
        if (from >= n) return new Ballot[](0);
        uint256 end = uint256(from) + count;
        if (end > n) end = n;
        out = new Ballot[](end - from);
        for (uint256 i = from; i < end; ++i) out[i - from] = _ballots[i];
    }

    /// @notice Everything a panel client needs to decrypt and tally one ballot.
    function ballotVotes(uint32 ballotId) external view returns (
        address[] memory voters, address[] memory readers, bytes[] memory saltBoxes,
        bytes32[] memory commits, bytes32[] memory salts, uint8[] memory attests
    ) {
        _ballot(ballotId);
        voters = _voters[ballotId];
        readers = _readers[ballotId];
        saltBoxes = _saltBoxes[ballotId];
        commits = new bytes32[](voters.length);
        salts = new bytes32[](voters.length);
        attests = new uint8[](voters.length);
        for (uint256 i; i < voters.length; ++i) {
            commits[i] = commitOf[ballotId][voters[i]];
            salts[i] = saltOf[ballotId][voters[i]];
            attests[i] = attestOf[ballotId][voters[i]];
        }
    }

    /// @notice Curators and observers who have not published an encryption key yet (ballots need all).
    function missingKeys() external view returns (address[] memory out) {
        uint256 c;
        for (uint256 i; i < _curators.length; ++i) if (encKey[_curators[i]] == 0) ++c;
        for (uint256 i; i < _observers.length; ++i) if (encKey[_observers[i]] == 0) ++c;
        out = new address[](c);
        c = 0;
        for (uint256 i; i < _curators.length; ++i) if (encKey[_curators[i]] == 0) out[c++] = _curators[i];
        for (uint256 i; i < _observers.length; ++i) if (encKey[_observers[i]] == 0) out[c++] = _observers[i];
    }

    // ───────────────────────────── internals ─────────────────────────────

    function _validate(Params memory p) private pure {
        if (p.passBps == 0 || p.passBps > 10_000) revert BadInput("passBps");
        if (p.quorumBps > 10_000) revert BadInput("quorumBps");
        if (p.commitWindow < MIN_WINDOW || p.commitWindow > MAX_WINDOW) revert BadInput("commitWindow");
        if (p.revealWindow < MIN_WINDOW || p.revealWindow > MAX_WINDOW) revert BadInput("revealWindow");
    }

    /// @dev Panel and rule changes must say why (who the account is, what the new rules fix); application
    ///      ballots may leave it empty because the application itself is the context.
    function _setReason(uint32 id, string calldata reason, bool required) private {
        if (bytes(reason).length > MAX_SUMMARY || (required && bytes(reason).length == 0)) revert BadInput("reason");
        _ballots[id].reason = reason;
    }

    function _open(
        Kind kind, uint32 appId, uint8 milestone, address target, Params memory np, string memory cid,
        bytes[] calldata saltBoxes
    ) private returns (uint32 id) {
        uint256 nc = _curators.length;
        uint256 no = _observers.length;
        if (saltBoxes.length != nc + no) revert BadInput("saltBoxes must cover curators then observers");
        id = uint32(_ballots.length);
        Ballot storage b = _ballots.push();
        b.kind = kind;
        b.appId = appId;
        b.milestone = milestone;
        b.target = target;
        b.newParams = np;
        b.cid = cid;
        b.openedAt = uint64(block.timestamp);
        b.commitEnd = uint64(block.timestamp) + params.commitWindow;
        b.revealEnd = b.commitEnd + params.revealWindow;
        b.eligible = uint16(nc);
        b.passBps = params.passBps;
        b.quorumBps = params.quorumBps;
        for (uint256 i; i < nc; ++i) {
            address v = _curators[i];
            if (encKey[v] == 0) revert MissingEncKey(v);
            isVoter[id][v] = true;
            _voters[id].push(v);
        }
        for (uint256 i; i < no; ++i) {
            if (encKey[_observers[i]] == 0) revert MissingEncKey(_observers[i]);
            _readers[id].push(_observers[i]);
        }
        for (uint256 i; i < saltBoxes.length; ++i) {
            if (saltBoxes[i].length == 0 || saltBoxes[i].length > 256) revert BadInput("saltBox");
            _saltBoxes[id].push(saltBoxes[i]);
        }
        _openBallots.push(id);
        _openIndex[id] = _openBallots.length;
        emit BallotOpened(id, kind, appId);
    }

    /// @dev When the attest phase began: the reveal deadline, or earlier if everyone committed and revealed.
    function _attestStart(Ballot storage b) private view returns (uint64) {
        return block.timestamp < b.revealEnd ? uint64(block.timestamp) : b.revealEnd;
    }

    function _finalize(uint32 ballotId, Ballot storage b, bool passed) private {
        b.finalized = true;
        b.passed = passed;
        _closeOpen(ballotId);
        address[] storage vs = _voters[ballotId];
        for (uint256 i; i < vs.length; ++i) {
            if (commitOf[ballotId][vs[i]] != 0 && saltOf[ballotId][vs[i]] == 0) missedReveals[vs[i]] += 1;
        }
        emit BallotFinalized(ballotId, passed);
        _enact(ballotId, b, passed);
    }

    function _enact(uint32 ballotId, Ballot storage b, bool passed) private {
        Kind k = b.kind;
        if (k == Kind.StartReview || k == Kind.SendQuestions || k == Kind.Decision || k == Kind.MilestoneReview) {
            uint32 id = b.appId;
            Application storage a = _apps[id];
            a.openBallot = 0;
            if (k == Kind.StartReview) {
                if (passed && a.stage == Stage.Applied) _setStage(id, a, Stage.UnderReview, Action.ReviewStarted);
            } else if (k == Kind.SendQuestions) {
                if (passed) {
                    _pushMessage(id, true, b.cid);
                    _setStage(id, a, Stage.Clarification, Action.QuestionsSent);
                }
            } else if (k == Kind.Decision) {
                if (passed) _setStage(id, a, Stage.Accepted, Action.Accepted);
                else _setStage(id, a, Stage.Rejected, Action.Rejected);
            } else {
                Milestone storage m = _milestones[id][b.milestone];
                m.updatedAt = uint64(block.timestamp);
                if (passed) {
                    m.status = MStatus.Approved;
                    _log(id, Action.MilestoneApproved, b.milestone);
                } else {
                    m.status = MStatus.ChangesRequested;
                    _log(id, Action.MilestoneChangesRequested, b.milestone);
                }
            }
            return;
        }
        if (!passed) return;
        if (k == Kind.AddCurator) {
            if (!isCurator[b.target]) _addCurator(b.target);
        } else if (k == Kind.RemoveCurator) {
            if (isCurator[b.target] && _curators.length > 1) _removeCurator(b.target);
        } else if (k == Kind.AddObserver) {
            if (!isObserver[b.target]) _addObserver(b.target);
        } else if (k == Kind.RemoveObserver) {
            if (isObserver[b.target]) _removeObserver(b.target);
        } else if (k == Kind.SetParams) {
            params = b.newParams;
            emit ParamsChanged(b.newParams);
        }
    }

    function _app(uint32 id) private view returns (Application storage) {
        if (id == 0 || id >= _apps.length) revert UnknownApplication();
        return _apps[id];
    }

    function _appForBallot(uint32 id) private view returns (Application storage a) {
        a = _app(id);
        if (a.openBallot != 0) revert BallotPending(a.openBallot);
    }

    function _ballot(uint32 id) private view returns (Ballot storage) {
        if (id == 0 || id >= _ballots.length) revert UnknownBallot();
        return _ballots[id];
    }

    function _milestone(uint32 id, uint8 index) private view returns (Milestone storage) {
        if (id == 0 || id >= _apps.length) revert UnknownApplication();
        if (index >= _milestones[id].length) revert BadMilestone();
        return _milestones[id][index];
    }

    function _setStage(uint32 id, Application storage a, Stage s, Action act) private {
        a.stage = s;
        a.updatedAt = uint64(block.timestamp);
        _log(id, act, 0);
        emit StageChanged(id, s);
    }

    function _log(uint32 id, Action act, uint8 milestone) private {
        _history[id].push(HistoryEntry({ action: act, milestone: milestone, at: uint64(block.timestamp) }));
    }

    function _pushMessage(uint32 id, bool fromPanel, string memory cid) private {
        if (bytes(cid).length == 0 || bytes(cid).length > MAX_CID) revert BadInput("cid");
        _messages[id].push(Message({ fromPanel: fromPanel, at: uint64(block.timestamp), cid: cid }));
    }

    function _addCurator(address who) private {
        if (who == address(0) || isCurator[who]) revert BadInput("curator");
        isCurator[who] = true;
        _curators.push(who);
        emit RoleChanged(who, true, isObserver[who]);
    }

    function _removeCurator(address who) private {
        if (!isCurator[who]) revert BadInput("curator");
        isCurator[who] = false;
        _removeFrom(_curators, who);
        emit RoleChanged(who, false, isObserver[who]);
    }

    function _addObserver(address who) private {
        if (who == address(0) || isObserver[who]) revert BadInput("observer");
        isObserver[who] = true;
        _observers.push(who);
        emit RoleChanged(who, isCurator[who], true);
    }

    function _removeObserver(address who) private {
        if (!isObserver[who]) revert BadInput("observer");
        isObserver[who] = false;
        _removeFrom(_observers, who);
        emit RoleChanged(who, isCurator[who], false);
    }

    function _setController(bytes32 account) private {
        controllerAccount = account;
        controller = h160Of(account);
        emit ControllerChanged(account, controller);
    }

    function _closeOpen(uint32 id) private {
        uint256 i = _openIndex[id];
        if (i == 0) return;
        uint256 last = _openBallots.length;
        if (i != last) {
            uint32 moved = _openBallots[last - 1];
            _openBallots[i - 1] = moved;
            _openIndex[moved] = i;
        }
        _openBallots.pop();
        delete _openIndex[id];
    }

    /// @dev setPanel changes who may vote, so every open ballot is cancelled (clients offer to reopen).
    function _cancelOpenBallots() private {
        while (_openBallots.length > 0) {
            uint32 id = _openBallots[_openBallots.length - 1];
            Ballot storage b = _ballots[id];
            b.cancelled = true;
            b.finalized = true;
            _closeOpen(id);
            if (b.appId != 0) {
                Application storage a = _apps[b.appId];
                if (a.openBallot == id) a.openBallot = 0;
                if (b.kind == Kind.Decision && a.stage == Stage.Voting) {
                    a.decisionBallot = 0;
                    _setStage(b.appId, a, Stage.UnderReview, Action.VoteCancelled);
                } else {
                    _log(b.appId, Action.VoteCancelled, b.milestone);
                }
            }
        }
    }

    function _dropSeatRequest(address who) private {
        uint256 n = _seatRequests.length;
        for (uint256 i; i < n; ++i) {
            if (_seatRequests[i].who == who) {
                _seatRequests[i] = _seatRequests[n - 1];
                _seatRequests.pop();
                return;
            }
        }
    }

    function _removeFrom(address[] storage list, address who) private {
        uint256 n = list.length;
        for (uint256 i; i < n; ++i) {
            if (list[i] == who) {
                list[i] = list[n - 1];
                list.pop();
                return;
            }
        }
    }
}
