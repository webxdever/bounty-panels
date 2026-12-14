// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Test.sol";
import "../src/BountyDirectory.sol";

contract BountyDirectoryTest is Test {
    BountyDirectory dir;
    address curatorsMultisig = address(0xC0);
    address otherMultisig = address(0xC1);
    address panel = address(0xBA);
    address panel2 = address(0xBB);

    function setUp() public { dir = new BountyDirectory(); }

    function _cs(address a, address b) internal pure returns (address[] memory cs) {
        cs = new address[](2); cs[0] = a; cs[1] = b;
    }

    function test_entryStoredUnderTheCaller_andVersioned() public {
        bytes32 key = dir.bountyKey("kusama", "multiAssetBounties", 3);
        vm.prank(curatorsMultisig);
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", panel, _cs(address(1), address(2)));
        BountyDirectory.Entry memory e = dir.entryOf(key, curatorsMultisig);
        assertEq(e.panel, panel);
        assertEq(e.curators.length, 2);
        assertEq(e.version, 1);
        // nobody else's entry is touched, and nobody can write for the multisig
        assertEq(dir.entryOf(key, otherMultisig).panel, address(0));
        vm.prank(otherMultisig);
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", panel2, _cs(address(3), address(4)));
        assertEq(dir.entryOf(key, curatorsMultisig).panel, panel);
        // a newer roster replaces the old one
        vm.prank(curatorsMultisig);
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", panel2, _cs(address(1), address(5)));
        e = dir.entryOf(key, curatorsMultisig);
        assertEq(e.panel, panel2);
        assertEq(e.curators[1], address(5));
        assertEq(e.version, 2);
        // several writers at once
        address[] memory ws = _cs(curatorsMultisig, otherMultisig);
        BountyDirectory.Entry[] memory es = dir.entriesOf(key, ws);
        assertEq(es[0].panel, panel2);
        assertEq(es[1].curators[0], address(3));
    }

    function test_clearWithdraws() public {
        bytes32 key = dir.bountyKey("polkadot", "bounties", 17);
        vm.startPrank(curatorsMultisig);
        dir.setPanel("polkadot", "bounties", 17, "paseo-asset-hub", panel, _cs(address(1), address(2)));
        dir.clear("polkadot", "bounties", 17);
        vm.stopPrank();
        BountyDirectory.Entry memory e = dir.entryOf(key, curatorsMultisig);
        assertEq(e.panel, address(0));
        assertEq(e.curators.length, 0);
        assertEq(e.version, 2);
    }

    function test_badInputRejected() public {
        vm.startPrank(curatorsMultisig);
        vm.expectRevert(abi.encodeWithSelector(BountyDirectory.BadInput.selector, "panel"));
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", address(0), _cs(address(1), address(2)));
        vm.expectRevert(abi.encodeWithSelector(BountyDirectory.BadInput.selector, "curators"));
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", panel, new address[](0));
        vm.expectRevert(abi.encodeWithSelector(BountyDirectory.BadInput.selector, "duplicate curator"));
        dir.setPanel("kusama", "multiAssetBounties", 3, "paseo-asset-hub", panel, _cs(address(1), address(1)));
        vm.stopPrank();
    }

    function test_keyMatchesTheRegistryScheme() public view {
        assertEq(dir.bountyKey("kusama", "multiAssetBounties", 3), keccak256(abi.encode("kusama", "multiAssetBounties", uint32(3))));
    }
}
