// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import "../src/BountyPanel.sol";
import "../src/BountyRegistry.sol";

contract BountyPanelTest is Test {
    BountyPanel bounty;
    bytes32 constant CTRL = keccak256("curator multisig");
    address ctrl;
    address c1 = address(0xC1);
    address c2 = address(0xC2);
    address c3 = address(0xC3);
    address obs = address(0x0B5);
    address applicant = address(0xAB);
    address outsider = address(0xBAD);
    bytes32 constant COMMON = keccak256("common salt, never on chain");

    bytes32 constant RELAY = keccak256("bridge stand-in");
    uint8 constant YES = 1;
    uint8 constant NO = 2;
    uint8 constant ABSTAIN = 3;

    function setUp() public {
        vm.warp(1_000_000);
        bounty = new BountyPanel(CTRL, RELAY, BountyPanel.Params({
            passBps: 5001, quorumBps: 5000, commitWindow: 3 hours, revealWindow: 2 hours
        }), BountyPanel.BountyRef("kusama", "multiAssetBounties", 3, "Cypherpunk Vision Fund"));
        ctrl = bounty.controller();
        address[] memory cs = new address[](3);
        cs[0] = c1; cs[1] = c2; cs[2] = c3;
        vm.prank(ctrl); bounty.setPanel(1, cs, bytes32(0));
        vm.prank(ctrl); bounty.setObserver(obs, true);
        address[4] memory all = [c1, c2, c3, obs];
        for (uint256 i; i < all.length; ++i) {
            vm.prank(all[i]);
            bounty.registerEncKey(keccak256(abi.encode(all[i])));
        }
    }

    uint256 panelSize = 4; // curators + observers; tracked here so _boxes() makes no call (keeps vm.prank)

    function _boxes() internal view returns (bytes[] memory b) {
        b = new bytes[](panelSize);
        for (uint256 i; i < b.length; ++i) b[i] = hex"5a17"; // stands in for the sealed commonSalt
    }

    function _submit() internal returns (uint32) {
        BountyPanel.MilestoneInput[] memory ms = new BountyPanel.MilestoneInput[](2);
        ms[0] = BountyPanel.MilestoneInput("Prototype", uint64(block.timestamp + 30 days), 4000);
        ms[1] = BountyPanel.MilestoneInput("Launch", uint64(block.timestamp + 60 days), 6000);
        vm.prank(applicant);
        return bounty.submitApplication("Mixnet wallet", "privacy", "short", "{}", hex"01", 10000, ms);
    }

    function _salt(address who, uint32 b) internal pure returns (bytes32) {
        return keccak256(abi.encode("one-time", who, b));
    }

    function _commit(uint32 b, address who, uint8 vote) internal {
        bytes32 h = keccak256(abi.encodePacked(vote, _salt(who, b), COMMON, who, b));
        vm.prank(who);
        bounty.commitVote(b, h);
    }

    function _reveal(uint32 b, address who) internal {
        vm.prank(who);
        bounty.revealSalt(b, _salt(who, b));
    }

    function _attest(uint32 b, address who, bool passed) internal {
        vm.prank(who);
        bounty.attestOutcome(b, passed);
    }

    /// Three votes, all revealed, then two curators attest the outcome they tallied locally.
    function _runBallot(uint32 b, uint8 v1, uint8 v2, uint8 v3, bool outcome) internal {
        _commit(b, c1, v1);
        _commit(b, c2, v2);
        _commit(b, c3, v3);
        _reveal(b, c1);
        _reveal(b, c2);
        _reveal(b, c3);
        _attest(b, c1, outcome);
        _attest(b, c2, outcome);
    }

    function _stage(uint32 id) internal view returns (BountyPanel.Stage) {
        return bounty.getApplication(id).stage;
    }

    function test_fullLifecycle_everyMoveIsAVote() public {
        uint32 id = _submit();
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Applied));

        vm.prank(c1); uint32 b1 = bounty.proposeStartReview(id, "", _boxes());
        assertEq(bounty.getApplication(id).openBallot, b1);
        _runBallot(b1, YES, YES, NO, true);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.UnderReview));

        // draft questions as panel notes, then vote to send the bundle
        vm.prank(c2); bounty.addNote(id, hex"d1");
        vm.prank(obs); bounty.addNote(id, hex"d2");
        vm.expectRevert(BountyPanel.NotPanel.selector);
        vm.prank(applicant); bounty.addNote(id, hex"d3");
        assertEq(bounty.getNotes(id).length, 2);

        vm.prank(c3); uint32 b2 = bounty.proposeQuestions(id, "bafkquestions", "", _boxes());
        _runBallot(b2, YES, YES, YES, true);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Clarification));
        assertEq(bounty.getMessages(id)[0].cid, "bafkquestions");
        assertTrue(bounty.getMessages(id)[0].fromPanel);

        vm.expectRevert(BountyPanel.NotApplicant.selector);
        vm.prank(outsider); bounty.answerQuestions(id, "bafkanswers");
        vm.prank(applicant); bounty.answerQuestions(id, "bafkanswers");
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.UnderReview));

        vm.prank(c1); uint32 b3 = bounty.proposeDecision(id, "", _boxes());
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Voting));
        _runBallot(b3, YES, NO, YES, true);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Accepted));

        vm.prank(applicant); bounty.submitMilestone(id, 0, "https://example.org/proto");
        vm.prank(c1); uint32 b4 = bounty.proposeMilestoneReview(id, 0, "", _boxes());
        _runBallot(b4, YES, YES, YES, true);
        assertEq(uint8(bounty.getMilestones(id)[0].status), uint8(BountyPanel.MStatus.Approved));
        vm.prank(c3); bounty.markMilestonePaid(id, 0, "multisig tx 0x123");

        vm.prank(applicant); bounty.submitMilestone(id, 1, "v1");
        vm.prank(c1); uint32 b5 = bounty.proposeMilestoneReview(id, 1, "", _boxes());
        _runBallot(b5, NO, NO, YES, false);
        assertEq(uint8(bounty.getMilestones(id)[1].status), uint8(BountyPanel.MStatus.ChangesRequested));
        vm.prank(applicant); bounty.submitMilestone(id, 1, "v2");
        vm.prank(c2); uint32 b6 = bounty.proposeMilestoneReview(id, 1, "", _boxes());
        _runBallot(b6, YES, YES, ABSTAIN, true);
        vm.prank(c2); bounty.markMilestonePaid(id, 1, "multisig tx 0x456");
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Completed));
        assertGt(bounty.getHistory(id).length, 10);
    }

    function test_votesStayPrivateOnChain() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        _commit(b, c1, YES);
        _commit(b, c2, NO);
        _commit(b, c3, YES);
        _reveal(b, c1);
        _reveal(b, c2);
        _reveal(b, c3);
        (address[] memory voters,, bytes[] memory boxes, bytes32[] memory commits, bytes32[] memory salts,) =
            bounty.ballotVotes(b);
        assertEq(voters.length, 3);
        assertEq(boxes.length, 4); // 3 curators + 1 observer can decrypt
        uint8 found;
        for (uint8 v = 1; v <= 3; ++v) {
            if (keccak256(abi.encodePacked(v, salts[1], COMMON, voters[1], b)) == commits[1]) found = v;
        }
        assertEq(found, NO); // a panel member holding the commonSalt recovers the vote
        for (uint8 v = 1; v <= 3; ++v) {
            assertTrue(keccak256(abi.encodePacked(v, salts[1], bytes32(0), voters[1], b)) != commits[1]);
        }
        assertFalse(bounty.getBallot(b).finalized);
    }

    function test_recommitReplacesVote_andPhases() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeDecision(id, "", _boxes());
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Commit));
        _commit(b, c1, YES);
        _commit(b, c1, NO);
        assertEq(bounty.getBallot(b).commits, 1);
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.WrongPhase.selector, BountyPanel.Phase.Commit));
        _reveal(b, c1);
        vm.warp(block.timestamp + 3 hours + 1);
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Reveal));
        _reveal(b, c1);
        vm.warp(block.timestamp + 2 hours);
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Attest));
        _attest(b, c1, false);
        vm.expectRevert(BountyPanel.BallotStillOpen.selector);
        bounty.finalize(b);
        vm.warp(block.timestamp + 2 hours + 1);
        bounty.finalize(b);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Rejected));
        assertEq(bounty.missedReveals(c1), 0);
    }

    function test_missedRevealCounted_andSoftRevealDeadline() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        _commit(b, c1, YES);
        _commit(b, c2, YES);
        vm.warp(block.timestamp + 5 hours + 10);
        _reveal(b, c1); // soft deadline: still allowed
        _attest(b, c1, true);
        _attest(b, c3, true); // c3 didn't vote but can tally and attest
        assertTrue(bounty.getBallot(b).passed);
        assertEq(bounty.missedReveals(c2), 1);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.UnderReview));
    }

    function test_failedMoveLeavesStage() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        _commit(b, c1, NO);
        _commit(b, c2, NO);
        _commit(b, c3, YES);
        _reveal(b, c1);
        _reveal(b, c2);
        _reveal(b, c3);
        _attest(b, c1, false);
        assertFalse(bounty.getBallot(b).finalized);
        _attest(b, c2, false);
        assertTrue(bounty.getBallot(b).finalized);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Applied));
        assertEq(bounty.getApplication(id).openBallot, 0);
    }

    function test_nobodyVotes_closesAsFailed() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        vm.warp(block.timestamp + 5 hours + 1);
        bounty.finalize(b);
        assertFalse(bounty.getBallot(b).passed);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Applied));
    }

    function test_oneOpenBallotPerApplication() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BallotPending.selector, b));
        vm.prank(c2); bounty.proposeDecision(id, "", boxes);
    }

    function test_outsidersAndObserversCannotAct() public {
        uint32 id = _submit();
        bytes[] memory boxes = _boxes();
        vm.expectRevert(BountyPanel.NotCurator.selector);
        vm.prank(outsider); bounty.proposeStartReview(id, "", boxes);
        vm.expectRevert(BountyPanel.NotCurator.selector);
        vm.prank(obs); bounty.proposeStartReview(id, "", boxes);
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", boxes);
        vm.expectRevert(BountyPanel.NotEligible.selector);
        vm.prank(obs); bounty.commitVote(b, keccak256("x"));
    }

    function test_withdrawCancelsOpenBallot() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeDecision(id, "", _boxes());
        vm.prank(applicant); bounty.withdraw(id);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Withdrawn));
        assertTrue(bounty.getBallot(b).cancelled);
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Done));
    }

    function test_ballotNeedsEveryonesKeyAndAllSaltBoxes() public {
        uint32 id = _submit();
        bytes[] memory short_ = new bytes[](3);
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "saltBoxes must cover curators then observers"));
        vm.prank(c1); bounty.proposeStartReview(id, "", short_);
        address c4 = address(0xC4);
        vm.prank(ctrl); bounty.setObserver(c4, true);
        panelSize = 5;
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.MissingEncKey.selector, c4));
        vm.prank(c1); bounty.proposeStartReview(id, "", boxes);
        assertEq(bounty.missingKeys().length, 1);
    }

    function test_curatorsOnlyFromController_observersByVote_params() public {
        address c4 = address(0xC4);
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "curators are set by the controller (setPanel)"));
        vm.prank(c1); bounty.proposeRole(BountyPanel.Kind.AddCurator, c4, "because", boxes);
        address[] memory cs = new address[](1); cs[0] = c4;
        vm.expectRevert(BountyPanel.NotController.selector);
        vm.prank(c1); bounty.setPanel(2, cs, bytes32(0));

        vm.prank(c1); uint32 b = bounty.proposeRole(BountyPanel.Kind.AddObserver, c4, "because", _boxes());
        _runBallot(b, YES, YES, ABSTAIN, true);
        assertTrue(bounty.isObserver(c4));
        panelSize = 5;
        vm.prank(c4); bounty.registerEncKey(keccak256("c4"));

        BountyPanel.Params memory p = BountyPanel.Params({
            passBps: 7500, quorumBps: 7500, commitWindow: 1 days, revealWindow: 12 hours
        });
        vm.prank(c2); uint32 b2 = bounty.proposeParams(p, "because", _boxes());
        _runBallot(b2, YES, YES, NO, true);
        assertEq(bounty.getParams().passBps, 7500);
        // the controller can override the rules directly
        p.passBps = 6000;
        vm.prank(ctrl); bounty.setParams(p);
        assertEq(bounty.getParams().passBps, 6000);
    }

    function test_rotation_replacesPanel_cancelsOpenBallots_movesController() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b1 = bounty.proposeStartReview(id, "", _boxes());
        _runBallot(b1, YES, YES, YES, true);
        vm.prank(c1); uint32 dec = bounty.proposeDecision(id, "", _boxes());
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Voting));
        vm.prank(c2); uint32 gov = bounty.proposeRole(BountyPanel.Kind.AddObserver, address(0xD0), "because", _boxes());
        assertEq(bounty.openBallots().length, 2);

        // two new signatories link their app accounts
        address n1 = address(0xE1); address n2 = address(0xE2);
        vm.prank(n1); bounty.requestSeat("signatory 5Abc");
        vm.prank(n2); bounty.requestSeat("signatory 5Def");
        vm.prank(outsider); bounty.requestSeat("would like to observe");
        assertEq(bounty.seatRequests().length, 3);

        // rotate: c2 and c3 leave, n1 and n2 join, and control moves to the new multisig
        bytes32 newCtrl = keccak256("new multisig");
        address[] memory cs = new address[](3); cs[0] = c1; cs[1] = n1; cs[2] = n2;
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadEpoch.selector, uint32(2)));
        vm.prank(ctrl); bounty.setPanel(3, cs, newCtrl);
        vm.prank(ctrl); bounty.setPanel(2, cs, newCtrl);

        assertTrue(bounty.isCurator(n1) && bounty.isCurator(n2) && bounty.isCurator(c1));
        assertFalse(bounty.isCurator(c2) || bounty.isCurator(c3));
        assertEq(bounty.curators().length, 3);
        assertEq(bounty.panelEpoch(), 2);
        assertEq(bounty.controllerAccount(), newCtrl);
        assertEq(bounty.controller(), bounty.h160Of(newCtrl));
        assertEq(bounty.seatRequests().length, 1); // the two who got seats are cleared
        // open ballots are cancelled, the application goes back to review
        assertEq(bounty.openBallots().length, 0);
        assertTrue(bounty.getBallot(dec).cancelled && bounty.getBallot(gov).cancelled);
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.UnderReview));
        assertEq(bounty.getApplication(id).openBallot, 0);
        // the old controller lost control in the same call
        vm.expectRevert(BountyPanel.NotController.selector);
        vm.prank(ctrl); bounty.setPanel(3, cs, bytes32(0));
        // removed curators can no longer act; votes on the cancelled ballot fail
        vm.expectRevert(BountyPanel.NotCurator.selector);
        vm.prank(c2); bounty.proposeStartReview(id, "", _boxes());
    }

    function test_bountyRef_and_h160() public view {
        BountyPanel.BountyRef memory r = bounty.bountyRef();
        assertEq(r.bountyId, 3);
        assertEq(r.network, "kusama");
        // pallet-revive mapping: keccak256(AccountId32)[12:]
        assertEq(bounty.h160Of(bytes32(uint256(1))), address(uint160(uint256(keccak256(abi.encodePacked(bytes32(uint256(1))))))));
    }

    function test_badParamsRejected() public {
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "passBps"));
        vm.prank(c1);
        bounty.proposeParams(BountyPanel.Params({ passBps: 0, quorumBps: 5000, commitWindow: 1 hours, revealWindow: 1 hours }), "because", boxes);
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "commitWindow"));
        vm.prank(c1);
        bounty.proposeParams(BountyPanel.Params({ passBps: 5001, quorumBps: 5000, commitWindow: 60, revealWindow: 1 hours }), "because", boxes);
    }

    function test_milestoneAmountsMustAddUp() public {
        BountyPanel.MilestoneInput[] memory ms = new BountyPanel.MilestoneInput[](1);
        ms[0] = BountyPanel.MilestoneInput("All", uint64(block.timestamp + 30 days), 500);
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "milestone amounts must add up to the total"));
        vm.prank(applicant);
        bounty.submitApplication("x", "c", "s", "{}", "", 1000, ms);
    }

    /// Same vector as test/crypto.test.ts: the browser and this encoding must agree.
    function test_commitVectorMatchesClient() public pure {
        bytes32 salt = keccak256(abi.encodePacked("one-time"));
        bytes32 common = keccak256(abi.encodePacked("common"));
        address voter = address(0xC1);
        uint32 ballot = 7;
        assertEq(keccak256(abi.encodePacked(uint8(2), salt, common, voter, ballot)), 0xaca6aab721fab2c1b4623b9d7283cd82f54f0784e3efa18ea094e29b0dd921c3);
    }

    function test_relayCopiesRoster_whenTheOldMultisigIsGone() public {
        address rel = bounty.relay();
        address[] memory cs = new address[](2); cs[0] = c2; cs[1] = c3;
        vm.prank(outsider); vm.expectRevert(BountyPanel.NotController.selector);
        bounty.setPanel(2, cs, bytes32(0));
        bytes32 newCtrl = keccak256("multisig appointed by governance");
        vm.prank(rel); bounty.setPanel(2, cs, newCtrl);
        assertEq(bounty.controllerAccount(), newCtrl);
        assertEq(bounty.curators().length, 2);
        // the old controller can't copy any more; the new one can
        vm.prank(ctrl); vm.expectRevert(BountyPanel.NotController.selector);
        bounty.setPanel(3, cs, bytes32(0));
        vm.prank(bounty.h160Of(newCtrl)); bounty.setPanel(3, cs, bytes32(0));
        // the relay hands its role on (or drops it)
        vm.prank(outsider); vm.expectRevert(BountyPanel.NotController.selector);
        bounty.setRelay(bytes32(0));
        vm.prank(rel); bounty.setRelay(bytes32(0));
        assertEq(bounty.relay(), address(0));
    }

    function test_poll_closesWithoutAttestation() public {
        vm.prank(outsider); vm.expectRevert(BountyPanel.NotCurator.selector);
        bounty.proposePoll(hex"aa", 3, _boxes());
        vm.prank(c1); vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "options"));
        bounty.proposePoll(hex"aa", 11, _boxes());
        vm.prank(c1); uint32 b = bounty.proposePoll(hex"5ea1ed", 4, _boxes());
        assertEq(bounty.pollBody(b), hex"5ea1ed");
        assertEq(bounty.getBallot(b).milestone, 4); // option count
        _commit(b, c1, 2); _commit(b, c2, 4); _commit(b, c3, 2);
        _reveal(b, c1); _reveal(b, c2); _reveal(b, c3);
        // everyone voted and opened: straight to the end, no attestation
        vm.prank(c1); vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "polls are not attested"));
        bounty.attestOutcome(b, true);
        bounty.finalize(b);
        assertTrue(bounty.getBallot(b).finalized);
    }

    function test_revealEndsEarly_whenEveryVoterOpened() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, "", _boxes());
        _commit(b, c1, YES); _commit(b, c2, YES); // c3 never votes
        vm.warp(block.timestamp + 3 hours + 1);    // voting window over
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Reveal));
        _reveal(b, c1); _reveal(b, c2);
        // both voters opened their votes: no waiting for the rest of the reveal window
        assertEq(uint8(bounty.phaseOf(b)), uint8(BountyPanel.Phase.Attest));
    }

    function test_applicantMessagesThePanel_anyStage() public {
        uint32 id = _submit();
        vm.prank(outsider); vm.expectRevert(BountyPanel.NotApplicant.selector);
        bounty.messagePanel(id, "bafyq");
        vm.prank(applicant); bounty.messagePanel(id, "bafyq");
        assertEq(uint8(_stage(id)), uint8(BountyPanel.Stage.Applied));
        BountyPanel.Message[] memory m = bounty.getMessages(id);
        assertEq(m.length, 1);
        assertFalse(m[0].fromPanel);
    }

    function test_notices() public {
        vm.prank(outsider); vm.expectRevert(BountyPanel.NotCurator.selector);
        bounty.postNotice("x", "y", "");
        vm.prank(c1); uint256 id = bounty.postNotice("Q4 transparency report", "Paid 3 milestones.", "");
        assertEq(bounty.noticeCount(), 1);
        assertEq(bounty.getNotice(id).author, c1);
        vm.prank(c2); vm.expectRevert(BountyPanel.NotCurator.selector);
        bounty.retractNotice(id);
        vm.prank(c1); bounty.retractNotice(id);
        assertTrue(bounty.getNotice(id).retracted);
    }
}

contract BountyRegistryTest is Test {
    function test_listAndDelist() public {
        BountyPanel p = new BountyPanel(keccak256("m"), bytes32(0), BountyPanel.Params(5001, 5000, 3 hours, 2 hours),
            BountyPanel.BountyRef("kusama", "multiAssetBounties", 3, "CVF"));
        BountyRegistry r = new BountyRegistry();
        r.list(address(p));
        vm.expectRevert(BountyRegistry.AlreadyListed.selector);
        r.list(address(p));
        BountyRegistry.Entry[] memory e = r.entries();
        assertEq(e.length, 1);
        assertEq(e[0].bountyId, 3);
        assertEq(e[0].name, "CVF");
        vm.expectRevert(BountyRegistry.NotController.selector);
        r.delist(address(p));
        vm.prank(p.controller()); r.delist(address(p));
        assertTrue(r.entries()[0].delisted);
    }

}

contract BountyPanelGrantsTest is BountyPanelTest {
    function test_grants_onlyPanelToPanel() public {
        bytes32[] memory refs = new bytes32[](2); refs[0] = keccak256("a"); refs[1] = keccak256("b");
        bytes[] memory boxes = new bytes[](2); boxes[0] = hex"01"; boxes[1] = hex"02";
        vm.expectRevert(BountyPanel.NotPanel.selector);
        vm.prank(outsider); bounty.addGrants(c2, refs, boxes);
        vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "not on the panel"));
        vm.prank(c1); bounty.addGrants(outsider, refs, boxes);
        vm.prank(obs); bounty.addGrants(c2, refs, boxes);
        (bytes32[] memory r, bytes[] memory b) = bounty.grantsOf(c2);
        assertEq(r.length, 2); assertEq(r[1], keccak256("b")); assertEq(b[0], hex"01");
    }

    function test_panelChangesNeedAReason() public {
        bytes[] memory boxes = _boxes();
        vm.prank(c1); vm.expectRevert(abi.encodeWithSelector(BountyPanel.BadInput.selector, "reason"));
        bounty.proposeRole(BountyPanel.Kind.AddObserver, address(0xD1), "", boxes);
        vm.prank(c1); uint32 b = bounty.proposeRole(BountyPanel.Kind.AddObserver, address(0xD1), "Dana, Kusama community observer", _boxes());
        assertEq(bounty.getBallot(b).reason, "Dana, Kusama community observer");
    }
}
