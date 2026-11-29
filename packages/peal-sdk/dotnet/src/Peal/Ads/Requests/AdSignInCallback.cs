using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AdSignInCallback
{
    /// <summary>
    /// The ad network to sign in to.
    /// </summary>
    [JsonIgnore]
    public required AdNetwork Network { get; set; }

    /// <summary>
    /// The `code` the network's page sent back, when the person allowed Peal.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// The `error` the network's page sent back, when the person refused or the sign-in failed.
    /// </summary>
    [JsonPropertyName("error")]
    public string? Error { get; set; }

    /// <summary>
    /// The `state` the network's page sent back.
    /// </summary>
    [JsonPropertyName("state")]
    public required string State { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
