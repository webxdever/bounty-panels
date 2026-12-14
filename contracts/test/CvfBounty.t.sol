// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import "../src/CvfBounty.sol";

contract CvfBountyTest is Test {
    CvfBounty bounty;
    address admin = address(0xA11CE);
    address c1 = address(0xC1);
    address c2 = address(0xC2);
    address c3 = address(0xC3);
    address obs = address(0x0B5);
    address applicant = address(0xAB);
    address outsider = address(0xBAD);
    bytes32 constant COMMON = keccak256("common salt, never on chain");

    uint8 constant YES = 1;
    uint8 constant NO = 2;
    uint8 constant ABSTAIN = 3;

    function setUp() public {
        vm.warp(1_000_000);
        bounty = new CvfBounty(admin, CvfBounty.Params({
            passBps: 5001, quorumBps: 5000, commitWindow: 3 hours, revealWindow: 2 hours
        }));
        vm.startPrank(admin);
        bounty.bootstrapSetCurator(c1, true);
        bounty.bootstrapSetCurator(c2, true);
        bounty.bootstrapSetCurator(c3, true);
        bounty.bootstrapSetObserver(obs, true);
        vm.stopPrank();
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
        CvfBounty.MilestoneInput[] memory ms = new CvfBounty.MilestoneInput[](2);
        ms[0] = CvfBounty.MilestoneInput("Prototype", uint64(block.timestamp + 30 days), 4000);
        ms[1] = CvfBounty.MilestoneInput("Launch", uint64(block.timestamp + 60 days), 6000);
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

    function _stage(uint32 id) internal view returns (CvfBounty.Stage) {
        return bounty.getApplication(id).stage;
    }

    function test_fullLifecycle_everyMoveIsAVote() public {
        uint32 id = _submit();
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Applied));

        vm.prank(c1); uint32 b1 = bounty.proposeStartReview(id, _boxes());
        assertEq(bounty.getApplication(id).openBallot, b1);
        _runBallot(b1, YES, YES, NO, true);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.UnderReview));

        // draft questions as panel notes, then vote to send the bundle
        vm.prank(c2); bounty.addNote(id, hex"d1");
        vm.prank(obs); bounty.addNote(id, hex"d2");
        vm.expectRevert(CvfBounty.NotPanel.selector);
        vm.prank(applicant); bounty.addNote(id, hex"d3");
        assertEq(bounty.getNotes(id).length, 2);

        vm.prank(c3); uint32 b2 = bounty.proposeQuestions(id, "bafkquestions", _boxes());
        _runBallot(b2, YES, YES, YES, true);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Clarification));
        assertEq(bounty.getMessages(id)[0].cid, "bafkquestions");
        assertTrue(bounty.getMessages(id)[0].fromPanel);

        vm.expectRevert(CvfBounty.NotApplicant.selector);
        vm.prank(outsider); bounty.answerQuestions(id, "bafkanswers");
        vm.prank(applicant); bounty.answerQuestions(id, "bafkanswers");
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.UnderReview));

        vm.prank(c1); uint32 b3 = bounty.proposeDecision(id, _boxes());
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Voting));
        _runBallot(b3, YES, NO, YES, true);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Accepted));

        vm.prank(applicant); bounty.submitMilestone(id, 0, "https://example.org/proto");
        vm.prank(c1); uint32 b4 = bounty.proposeMilestoneReview(id, 0, _boxes());
        _runBallot(b4, YES, YES, YES, true);
        assertEq(uint8(bounty.getMilestones(id)[0].status), uint8(CvfBounty.MStatus.Approved));
        vm.prank(c3); bounty.markMilestonePaid(id, 0, "multisig tx 0x123");

        vm.prank(applicant); bounty.submitMilestone(id, 1, "v1");
        vm.prank(c1); uint32 b5 = bounty.proposeMilestoneReview(id, 1, _boxes());
        _runBallot(b5, NO, NO, YES, false);
        assertEq(uint8(bounty.getMilestones(id)[1].status), uint8(CvfBounty.MStatus.ChangesRequested));
        vm.prank(applicant); bounty.submitMilestone(id, 1, "v2");
        vm.prank(c2); uint32 b6 = bounty.proposeMilestoneReview(id, 1, _boxes());
        _runBallot(b6, YES, YES, ABSTAIN, true);
        vm.prank(c2); bounty.markMilestonePaid(id, 1, "multisig tx 0x456");
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Completed));
        assertGt(bounty.getHistory(id).length, 10);
    }

    function test_votesStayPrivateOnChain() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, _boxes());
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
        vm.prank(c1); uint32 b = bounty.proposeDecision(id, _boxes());
        assertEq(uint8(bounty.phaseOf(b)), uint8(CvfBounty.Phase.Commit));
        _commit(b, c1, YES);
        _commit(b, c1, NO);
        assertEq(bounty.getBallot(b).commits, 1);
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.WrongPhase.selector, CvfBounty.Phase.Commit));
        _reveal(b, c1);
        vm.warp(block.timestamp + 3 hours + 1);
        assertEq(uint8(bounty.phaseOf(b)), uint8(CvfBounty.Phase.Reveal));
        _reveal(b, c1);
        vm.warp(block.timestamp + 2 hours);
        assertEq(uint8(bounty.phaseOf(b)), uint8(CvfBounty.Phase.Attest));
        _attest(b, c1, false);
        vm.expectRevert(CvfBounty.BallotStillOpen.selector);
        bounty.finalize(b);
        vm.warp(block.timestamp + 2 hours + 1);
        bounty.finalize(b);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Rejected));
        assertEq(bounty.missedReveals(c1), 0);
    }

    function test_missedRevealCounted_andSoftRevealDeadline() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, _boxes());
        _commit(b, c1, YES);
        _commit(b, c2, YES);
        vm.warp(block.timestamp + 5 hours + 10);
        _reveal(b, c1); // soft deadline: still allowed
        _attest(b, c1, true);
        _attest(b, c3, true); // c3 didn't vote but can tally and attest
        assertTrue(bounty.getBallot(b).passed);
        assertEq(bounty.missedReveals(c2), 1);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.UnderReview));
    }

    function test_failedMoveLeavesStage() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, _boxes());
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
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Applied));
        assertEq(bounty.getApplication(id).openBallot, 0);
    }

    function test_nobodyVotes_closesAsFailed() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, _boxes());
        vm.warp(block.timestamp + 5 hours + 1);
        bounty.finalize(b);
        assertFalse(bounty.getBallot(b).passed);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Applied));
    }

    function test_oneOpenBallotPerApplication() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, _boxes());
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BallotPending.selector, b));
        vm.prank(c2); bounty.proposeDecision(id, boxes);
    }

    function test_outsidersAndObserversCannotAct() public {
        uint32 id = _submit();
        bytes[] memory boxes = _boxes();
        vm.expectRevert(CvfBounty.NotCurator.selector);
        vm.prank(outsider); bounty.proposeStartReview(id, boxes);
        vm.expectRevert(CvfBounty.NotCurator.selector);
        vm.prank(obs); bounty.proposeStartReview(id, boxes);
        vm.prank(c1); uint32 b = bounty.proposeStartReview(id, boxes);
        vm.expectRevert(CvfBounty.NotEligible.selector);
        vm.prank(obs); bounty.commitVote(b, keccak256("x"));
    }

    function test_withdrawCancelsOpenBallot() public {
        uint32 id = _submit();
        vm.prank(c1); uint32 b = bounty.proposeDecision(id, _boxes());
        vm.prank(applicant); bounty.withdraw(id);
        assertEq(uint8(_stage(id)), uint8(CvfBounty.Stage.Withdrawn));
        assertTrue(bounty.getBallot(b).cancelled);
        assertEq(uint8(bounty.phaseOf(b)), uint8(CvfBounty.Phase.Done));
    }

    function test_ballotNeedsEveryonesKeyAndAllSaltBoxes() public {
        uint32 id = _submit();
        bytes[] memory short_ = new bytes[](3);
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BadInput.selector, "saltBoxes must cover curators then observers"));
        vm.prank(c1); bounty.proposeStartReview(id, short_);
        address c4 = address(0xC4);
        vm.prank(admin); bounty.bootstrapSetCurator(c4, true);
        panelSize = 5;
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.MissingEncKey.selector, c4));
        vm.prank(c1); bounty.proposeStartReview(id, boxes);
        assertEq(bounty.missingKeys().length, 1);
    }

    function test_governance_roles_and_params() public {
        vm.prank(admin); bounty.endBootstrap();
        vm.expectRevert(CvfBounty.NotBootstrapAdmin.selector);
        vm.prank(admin); bounty.bootstrapSetCurator(outsider, true);

        address c4 = address(0xC4);
        vm.prank(c1); uint32 b = bounty.proposeRole(CvfBounty.Kind.AddCurator, c4, _boxes());
        _runBallot(b, YES, YES, ABSTAIN, true);
        assertTrue(bounty.isCurator(c4));
        panelSize = 5;
        vm.prank(c4); bounty.registerEncKey(keccak256("c4"));

        CvfBounty.Params memory p = CvfBounty.Params({
            passBps: 7500, quorumBps: 7500, commitWindow: 1 days, revealWindow: 12 hours
        });
        vm.prank(c4); uint32 b2 = bounty.proposeParams(p, _boxes());
        _commit(b2, c1, YES); _commit(b2, c2, YES); _commit(b2, c3, YES); _commit(b2, c4, NO);
        _reveal(b2, c1); _reveal(b2, c2); _reveal(b2, c3); _reveal(b2, c4);
        _attest(b2, c1, true); _attest(b2, c2, true);
        assertFalse(bounty.getBallot(b2).finalized); // 2 of 4 is not more than half
        _attest(b2, c3, true);
        assertEq(bounty.getParams().passBps, 7500);
        assertEq(bounty.getParams().commitWindow, 1 days);

        vm.prank(c1); uint32 b3 = bounty.proposeRole(CvfBounty.Kind.RemoveCurator, c4, _boxes());
        CvfBounty.Ballot memory bl = bounty.getBallot(b3);
        assertEq(bl.commitEnd - bl.openedAt, 1 days);
        assertEq(bl.passBps, 7500);

        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BadInput.selector, "kind"));
        vm.prank(c1); bounty.proposeRole(CvfBounty.Kind.Decision, c4, boxes);
    }

    function test_badParamsRejected() public {
        bytes[] memory boxes = _boxes();
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BadInput.selector, "passBps"));
        vm.prank(c1);
        bounty.proposeParams(CvfBounty.Params({ passBps: 0, quorumBps: 5000, commitWindow: 1 hours, revealWindow: 1 hours }), boxes);
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BadInput.selector, "commitWindow"));
        vm.prank(c1);
        bounty.proposeParams(CvfBounty.Params({ passBps: 5001, quorumBps: 5000, commitWindow: 60, revealWindow: 1 hours }), boxes);
    }

    function test_milestoneAmountsMustAddUp() public {
        CvfBounty.MilestoneInput[] memory ms = new CvfBounty.MilestoneInput[](1);
        ms[0] = CvfBounty.MilestoneInput("All", uint64(block.timestamp + 30 days), 500);
        vm.expectRevert(abi.encodeWithSelector(CvfBounty.BadInput.selector, "milestone amounts must add up to the total"));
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
}
